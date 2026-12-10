import pg from 'pg';
import { config } from './config.js';
import { dbSsl } from './db-ssl.js';

// One Supabase (PostgreSQL) database, in the schema config.dbSchema ("app"; the tests use
// "app_test"). The queries keep the style they were first written in (for MySQL):
//   `?` placeholders; an array value expands to a list (`IN (?)`), an array of arrays to rows
//   (`VALUES ?`); query() resolves to [rows] for a SELECT, or [{ affectedRows, insertId }] for a
//   write (insertId comes from `RETURNING id`).

pg.types.setTypeParser(20, (v) => Number(v)); // bigint ids and COUNT(*) as numbers (all far below 2^53)
pg.types.setTypeParser(1082, (v) => v);       // DATE as 'YYYY-MM-DD', never shifted by the time zone

function toPg(sql, params = []) {
  const values = [];
  const one = (v) => { values.push(v); return `$${values.length}`; };
  let i = 0;
  const text = sql.replace(/\?/g, () => {
    const v = params[i++];
    if (!Array.isArray(v)) return one(v);
    if (Array.isArray(v[0])) return v.map((row) => `(${row.map(one).join(', ')})`).join(', ');
    return v.map(one).join(', ');
  });
  return { text, values };
}

function runner(target) {
  return {
    async query(sql, params) {
      const { text, values } = toPg(sql, params);
      const r = await target.query(text, values);
      if (r.command === 'SELECT') return [r.rows];
      return [{ affectedRows: r.rowCount, insertId: r.rows[0]?.id, rows: r.rows }];
    },
  };
}

if (!/^[a-z_][a-z0-9_]*$/.test(config.dbSchema)) throw new Error('DB_SCHEMA may only contain a-z, 0-9 and _');
// Every connection starts in the app's schema.
// On Vercel every running copy of the server has its own pool, and the Supabase session pooler
// allows only 15 connections in all: a few copies with 10 each filled it and every request failed
// ("max clients reached"). So there: 2 per copy, closed after 1 s idle so paused copies hold none.
// That alone was not enough, so on Vercel the session pooler URL (port 5432) is switched to
// Supabase's transaction pooler (port 6543), made for serverless: it takes far more clients, and
// it keeps search_path and runs every query here (all 30 tests pass through it).
const onVercel = Boolean(process.env.VERCEL);
const dbUrl = onVercel ? config.databaseUrl.replace(/(\.pooler\.supabase\.com):5432\b/, '$1:6543') : config.databaseUrl;
const pool = new pg.Pool({
  connectionString: dbUrl, ssl: dbSsl(), options: `-c search_path=${config.dbSchema}`,
  max: Number(process.env.DB_POOL_MAX || (onVercel ? 2 : 10)),
  idleTimeoutMillis: onVercel ? 1000 : 10000,
});

export const db = runner(pool);
// Two names from when there were two databases; both are now this one database.
export const authDb = db;
export const clientsDb = db;

export async function withTransaction(_db, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(runner(client));
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Once a day: drop logins that ended over 90 days ago (the dashboard's activity counts look back
// 30 days at most) and codes older than a week (the daily code limit looks back 1 day).
export function tidy() {
  return Promise.all([
    db.query('DELETE FROM sessions WHERE COALESCE(revoked_at, expires_at) < now() - make_interval(days => 90)'),
    db.query('DELETE FROM otp_codes WHERE created_at < now() - make_interval(days => 7)'),
  ]);
}

export async function closePools() {
  await pool.end();
}
