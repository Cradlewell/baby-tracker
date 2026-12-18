import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { Router } from 'express';
import bcrypt from 'bcryptjs';
import { authDb, clientsDb, withTransaction } from '../db.js';
import { config } from '../config.js';
import { createSession, revokeSession, requireAuth, indiaDate } from '../sessions.js';
import { unauthorized, forbidden, notFound, badRequest } from '../errors.js';
import { sendEmail } from '../email.js';
import { escapeHtml } from '../html.js';
import { removeExpiredRequests } from '../approval.js';
import { limiter } from '../rateLimit.js';

// The admin dashboard: a web page (/admin) and the read-only numbers it shows (/admin/api).
// Only accounts with the 'admin' role can log in (npm run admin -- create-admin).

const here = path.dirname(fileURLToPath(import.meta.url));
export const adminPages = express.static(path.join(here, '..', '..', 'public', 'admin'), { index: 'index.html' });

export const adminRouter = Router();
// Only the CLI makes admins: an email address alone proves nothing, since sign-up never checks
// that the person owns the mailbox.
const isAdmin = (role) => role === 'admin';

const DAY = 86400000;

// 10 wrong passwords lock the login for 5 minutes; correct logins never count.
adminRouter.post('/login', limiter('admin-login', 10, 5, 'Too many wrong passwords. Please wait 5 minutes and try again.', { failuresOnly: true }), async (req, res) => {
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const [rows] = email
    ? await authDb.query("SELECT id, full_name, email, password_hash, role FROM users WHERE email = ? AND verification_status = 'verified'", [email])
    : [[]];
  const user = rows[0];
  const ok = user && await bcrypt.compare(password, user.password_hash);
  // One answer for every failure, so the page never tells who is an admin.
  if (!ok || !isAdmin(user.role)) throw unauthorized('invalid_credentials', 'Incorrect email or password, or this account is not an admin.');
  const token = await createSession(user.id);
  res.json({ token, name: user.full_name });
});

function requireAdmin(req, _res, next) {
  if (!isAdmin(req.auth?.role)) return next(forbidden('not_admin', 'This account is not an admin.'));
  next();
}
adminRouter.use(requireAuth, requireAdmin);

adminRouter.post('/logout', async (req, res) => {
  await revokeSession(req.auth.sessionId);
  res.json({ loggedOut: true });
});

const ms = (d) => (d ? new Date(d).getTime() : 0);
const iso = (d) => (d ? new Date(d).toISOString() : null);
// Client ID shown to the admin: CW-C-0001.
const clientCode = (id) => `CW-C-${String(id).padStart(4, '0')}`;
const ACTIVE_ACCESS = 'revoked_at IS NULL AND (expires_at IS NULL OR expires_at > now())';

// Activity log: every change an admin makes in the dashboard.
async function logAction(req, action, detail) {
  await clientsDb.query('INSERT INTO admin_actions (admin_id, admin_name, action, detail) VALUES (?, ?, ?, ?)',
    [req.auth.userId, req.auth.user.fullName || 'Admin', action, detail]);
}
const who = (u) => `${u.full_name} (${u.email})`;
async function familyLabel(clientId) {
  const [[c]] = await clientsDb.query('SELECT name FROM clients WHERE id = ?', [clientId]);
  return `${c?.name || 'Removed family'} (${clientCode(clientId)})`;
}

async function nurseNames(ids) {
  if (!ids.length) return new Map();
  const [rows] = await authDb.query('SELECT id, full_name, email FROM users WHERE id IN (?)', [ids]);
  return new Map(rows.map((r) => [Number(r.id), { name: r.full_name, email: r.email }]));
}

adminRouter.get('/overview', async (_req, res) => {
  await removeExpiredRequests();
  const [[users], [[fam]], [[bab]], [pairs], [crashes], [[newFamilies]], [activity]] = await Promise.all([
    authDb.query("SELECT id, role, full_name, email, phone, created_at, approval_status FROM users WHERE verification_status = 'verified'"),
    clientsDb.query('SELECT COUNT(*) AS n FROM clients'),
    clientsDb.query('SELECT COUNT(*) AS n FROM babies'),
    clientsDb.query(`SELECT DISTINCT client_id FROM client_access WHERE ${ACTIVE_ACCESS}`),
    authDb.query('SELECT COUNT(*) AS n FROM crash_reports WHERE created_at > now() - make_interval(days => 7)'),
    clientsDb.query('SELECT COUNT(*) AS n FROM clients WHERE created_at > now() - make_interval(days => 7)'),
    // Families that recorded anything, per India-time day, today and the 29 days before.
    clientsDb.query(
      `SELECT (r.created_at AT TIME ZONE 'Asia/Kolkata')::date AS day, COUNT(DISTINCT b.client_id) AS n
         FROM monitoring_records r JOIN babies b ON b.id = r.baby_id
        WHERE r.created_at > now() - make_interval(days => 91)
          AND (r.created_at AT TIME ZONE 'Asia/Kolkata')::date >= ?::date
        GROUP BY 1 ORDER BY 1`,
      [indiaDate(Date.now() - 89 * DAY)]
    ),
  ]);
  res.json({
    activity: activity.map((a) => ({ day: a.day, n: Number(a.n) })),
    care: { nurseAssisted: pairs.length, selfTracking: Math.max(0, Number(fam.n) - pairs.length) },
    pendingNurses: users.filter((u) => u.role === 'nurse' && u.approval_status === 'pending')
      .map((u) => ({
        id: Number(u.id), name: u.full_name, email: u.email, phone: u.phone, signedUp: iso(u.created_at),
        expires: new Date(ms(u.created_at) + config.approvalDays * DAY).toISOString(),
      })),
    approvalDays: config.approvalDays,
    alerts: { crashes7: Number(crashes[0].n), newFamilies7: Number(newFamilies.n) },
    totals: {
      // Play Store installs aren't visible to the server; every account made in the app is.
      appUsers: users.filter((u) => u.role === 'nurse' || u.role === 'client').length,
      families: Number(fam.n),
      babies: Number(bab.n),
      nurses: users.filter((u) => u.role === 'nurse' && u.approval_status === 'approved').length,
    },
  });
});

adminRouter.get('/families', async (_req, res) => {
  const [[clients], [lastRec], [pairs], [babyRows], [vaccines], [contacts]] = await Promise.all([
    clientsDb.query('SELECT id, name, phone, email, user_id, created_at FROM clients'),
    // tracked: when the family last logged an entry; days7: India-time days with an entry, today and the 6 days before.
    clientsDb.query(
      `SELECT b.client_id, MAX(r.created_at) AS tracked,
              COUNT(DISTINCT (r.created_at AT TIME ZONE 'Asia/Kolkata')::date)
                FILTER (WHERE (r.created_at AT TIME ZONE 'Asia/Kolkata')::date >= ?::date) AS days7
         FROM monitoring_records r JOIN babies b ON b.id = r.baby_id GROUP BY b.client_id`,
      [indiaDate(Date.now() - 6 * DAY)]
    ),
    clientsDb.query(`SELECT client_id, user_id FROM client_access WHERE ${ACTIVE_ACCESS}`),
    clientsDb.query("SELECT id, client_id, name, details->>'dob' AS dob FROM babies ORDER BY position DESC, created_at"),
    clientsDb.query(
      `SELECT b.id AS baby_id, b.client_id, b.name AS baby, r.data->>'name' AS name, r.data->>'dueDate' AS due,
              r.data->>'completed' = 'true' AS given
         FROM monitoring_records r JOIN babies b ON b.id = r.baby_id
        WHERE r.record_type = 'vaccination' AND r.data->>'dueDate' IS NOT NULL`
    ),
    clientsDb.query('SELECT DISTINCT ON (client_id) id, client_id, admin_name, created_at FROM family_contacts ORDER BY client_id, created_at DESC'),
  ]);
  const contactOf = new Map(contacts.map((c) => [Number(c.client_id), { id: Number(c.id), by: c.admin_name, at: iso(c.created_at) }]));
  // Overdue: not marked given and 1 to 60 days late (India time), oldest first. Older ones are
  // usually given but never ticked. A baby with vaccines due and none ever ticked is reported as
  // "not being recorded" instead, so a parent who doesn't use the vaccine list isn't a wall of alerts.
  const today = indiaDate(); const oldest = indiaDate(Date.now() - 60 * DAY);
  const anyGiven = new Set(vaccines.filter((v) => v.given).map((v) => v.baby_id));
  const overdue = new Map(); const notRecorded = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); if (!m.get(k).includes(v)) m.get(k).push(v); };
  for (const v of vaccines.sort((x, y) => ms(x.due) - ms(y.due))) {
    const t = ms(v.due);
    if (v.given || !t || indiaDate(t) >= today) continue;
    const cid = Number(v.client_id);
    if (!anyGiven.has(v.baby_id)) push(notRecorded, cid, v.baby);
    else if (indiaDate(t) >= oldest) push(overdue, cid, { baby: v.baby, name: v.name || 'Vaccine', due: new Date(t).toISOString() });
  }
  const nurses = await nurseNames([...new Set(pairs.map((p) => Number(p.user_id)))]);
  const nursesOf = (cid) => pairs.filter((p) => Number(p.client_id) === cid)
    .map((p) => ({ id: Number(p.user_id), name: nurses.get(Number(p.user_id))?.name || `#${p.user_id}` }));
  const babiesOf = (cid) => babyRows.filter((b) => Number(b.client_id) === cid).map((b) => ({ id: b.id, name: b.name, dob: b.dob || null }));
  const parentIds = clients.map((c) => c.user_id).filter(Boolean);
  const [parents] = parentIds.length ? await authDb.query('SELECT id, email FROM users WHERE id IN (?)', [parentIds]) : [[]];
  const parentEmail = new Map(parents.map((p) => [Number(p.id), p.email]));
  const l = new Map(lastRec.map((r) => [Number(r.client_id), r]));
  res.json({
    families: clients.map((c) => ({
      id: c.id, code: clientCode(c.id), name: c.name, phone: c.phone, created: iso(c.created_at),
      babyList: babiesOf(Number(c.id)),
      assignedNurses: nursesOf(Number(c.id)),
      email: (c.user_id && parentEmail.get(Number(c.user_id))) || c.email || null,
      lastTracked: iso(l.get(Number(c.id))?.tracked),
      days7: Number(l.get(Number(c.id))?.days7 || 0),
      overdueVaccines: overdue.get(Number(c.id)) || [],
      vaccinesNotRecorded: notRecorded.get(Number(c.id)) || [],
      lastContact: contactOf.get(Number(c.id)) || null,
    })),
  });
});

// A baby's saved records, for the app's own monthly report built in the admin's browser.
adminRouter.get('/families/:id/babies/:babyId/records', async (req, res) => {
  const [[baby]] = await clientsDb.query(
    'SELECT id, name, details FROM babies WHERE id = ? AND client_id = ?', [req.params.babyId, Number(req.params.id)]
  );
  if (!baby) throw notFound('baby_not_found', 'Choose a baby of this family.');
  const [rows] = await clientsDb.query('SELECT record_type, data FROM monitoring_records WHERE baby_id = ? ORDER BY position DESC', [baby.id]);
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  const records = {};
  for (const r of rows) (records[r.record_type] ||= []).push(parse(r.data));
  res.json({ baby: { ...(parse(baby.details) || {}), id: baby.id, name: baby.name }, records });
});

// Approve or reject a nurse who signed up in the app. The nurse is told by email; if the email
// can't be sent the decision still stands (they see it when they next log in).
const DECISION_EMAIL = {
  approved: (name) => ({
    subject: 'Your Cradlewell nurse account is approved',
    text: `Hello ${name},\n\nYour nurse account has been approved. You can now log in to the Cradlewell app.\n\nCradlewell · care@cradlewell.com`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#1B1F2E">
  <h2 style="color:#5F47FF;margin:0 0 12px">You're approved</h2>
  <p>Hello ${escapeHtml(name)},</p>
  <p>Your nurse account has been approved. You can now log in to the Cradlewell app.</p>
  <p style="color:#5A6690;font-size:13px">Cradlewell · care@cradlewell.com</p>
</div>`,
  }),
  rejected: (name) => ({
    subject: 'About your Cradlewell nurse account',
    text: `Hello ${name},\n\nWe could not approve your nurse account in the Cradlewell app. If you think this is a mistake, write to us at care@cradlewell.com.\n\nCradlewell`,
    html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:480px;margin:0 auto;color:#1B1F2E">
  <h2 style="color:#5F47FF;margin:0 0 12px">About your nurse account</h2>
  <p>Hello ${escapeHtml(name)},</p>
  <p>We could not approve your nurse account in the Cradlewell app. If you think this is a mistake, write to us at care@cradlewell.com.</p>
  <p style="color:#5A6690;font-size:13px">Cradlewell</p>
</div>`,
  }),
};
for (const [action, status] of [['approve', 'approved'], ['reject', 'rejected']]) {
  adminRouter.post(`/nurses/:id/${action}`, async (req, res) => {
    const id = Number(req.params.id);
    // One statement, so a double click or two admins at once decide only once.
    const [{ rows: [nurse] }] = await authDb.query(
      "UPDATE users SET approval_status = ? WHERE id = ? AND role = 'nurse' AND approval_status = 'pending' RETURNING full_name, email",
      [status, id]
    );
    if (!nurse) throw notFound('nurse_not_pending', 'This nurse is not waiting for approval any more. Refresh the page.');
    await logAction(req, `nurse_${status}`, who(nurse));
    let emailed = true;
    try {
      await sendEmail(nurse.email, DECISION_EMAIL[status](nurse.full_name));
    } catch (_) {
      emailed = false;
    }
    res.json({ id, status, emailed });
  });
}

// Feeding, diaper and medicine entries changed in the last 2 days, per baby: Needs attention runs
// the app's own health check on them in the admin's browser (the same alerts parents see).
adminRouter.get('/health', async (_req, res) => {
  const [rows] = await clientsDb.query(
    `SELECT b.id, b.client_id, b.name, b.details, r.record_type, r.data
       FROM monitoring_records r JOIN babies b ON b.id = r.baby_id
      WHERE r.record_type IN ('feeding', 'diaper', 'medicine') AND r.updated_at > now() - make_interval(days => 2)
      ORDER BY r.position DESC`
  );
  const parse = (v) => (typeof v === 'string' ? JSON.parse(v) : v);
  const babies = new Map();
  for (const r of rows) {
    if (!babies.has(r.id)) {
      babies.set(r.id, { clientId: Number(r.client_id), id: r.id, name: r.name, dob: parse(r.details)?.dob || null, records: { feeding: [], diaper: [], medicine: [] } });
    }
    babies.get(r.id).records[r.record_type].push(parse(r.data));
  }
  res.json({ babies: [...babies.values()] });
});

// Approved nurses, newest first, each with the families they can currently see.
adminRouter.get('/nurses', async (_req, res) => {
  const [[users], [links], [clients]] = await Promise.all([
    authDb.query("SELECT id, full_name, email, phone, created_at FROM users WHERE role = 'nurse' AND approval_status = 'approved' AND verification_status = 'verified' ORDER BY created_at DESC"),
    clientsDb.query(`SELECT DISTINCT user_id, client_id FROM client_access WHERE ${ACTIVE_ACCESS}`),
    clientsDb.query('SELECT id, name FROM clients'),
  ]);
  const name = new Map(clients.map((c) => [Number(c.id), c.name]));
  res.json({
    nurses: users.map((u) => ({
      id: Number(u.id), name: u.full_name, email: u.email, phone: u.phone, joined: iso(u.created_at),
      families: links.filter((l) => Number(l.user_id) === Number(u.id) && name.has(Number(l.client_id)))
        .map((l) => ({ id: Number(l.client_id), name: name.get(Number(l.client_id)) })),
    })),
  });
});

// Delete a nurse's account permanently. Their access to families and their sessions go with it
// (ON DELETE CASCADE); families and records stay. Only nurse accounts, never parents or admins.
adminRouter.post('/nurses/:id/delete', async (req, res) => {
  if (req.body?.confirm !== 'DELETE') throw badRequest('confirm_required', 'Type DELETE to confirm.');
  const [{ rows: [nurse] }] = await authDb.query("DELETE FROM users WHERE id = ? AND role = 'nurse' RETURNING full_name, email", [Number(req.params.id)]);
  if (!nurse) throw notFound('nurse_not_found', 'This nurse no longer exists. Refresh the page.');
  await logAction(req, 'nurse_deleted', who(nurse));
  res.json({ deleted: true });
});

// The activity log, newest first (the last 500 actions).
adminRouter.get('/log', async (_req, res) => {
  const [rows] = await clientsDb.query('SELECT id, admin_name, action, detail, created_at FROM admin_actions ORDER BY created_at DESC, id DESC LIMIT 500');
  res.json({ log: rows.map((r) => ({ id: Number(r.id), by: r.admin_name, action: r.action, detail: r.detail, at: iso(r.created_at) })) });
});

// "Contacted" mark from Needs attention: who called the family and when. Undo removes a mark.
adminRouter.post('/families/:id/contacted', async (req, res) => {
  const clientId = Number(req.params.id);
  const [[family]] = await clientsDb.query('SELECT id FROM clients WHERE id = ?', [clientId]);
  if (!family) throw notFound('client_not_found', 'This family no longer exists. Refresh the page.');
  const [r] = await clientsDb.query(
    'INSERT INTO family_contacts (client_id, admin_id, admin_name) VALUES (?, ?, ?) RETURNING id',
    [clientId, req.auth.userId, req.auth.user.fullName || 'Admin']
  );
  await logAction(req, 'family_contacted', await familyLabel(clientId));
  res.status(201).json({ id: r.insertId });
});
// Delete a family permanently: the family, its babies and every record (and the nurses' access and
// contact marks with them), plus the parent's own account when they signed up. Can't be undone.
adminRouter.post('/families/:id/delete', async (req, res) => {
  if (req.body?.confirm !== 'DELETE') throw badRequest('confirm_required', 'Type DELETE to confirm.');
  const clientId = Number(req.params.id);
  const label = await familyLabel(clientId);
  const gone = await withTransaction(clientsDb, async (conn) => {
    const [[family]] = await conn.query('SELECT id, user_id FROM clients WHERE id = ? FOR UPDATE', [clientId]);
    if (!family) return null;
    const [[parent]] = family.user_id
      ? await conn.query("SELECT id, full_name, email FROM users WHERE id = ? AND role = 'client'", [family.user_id])
      : [[null]];
    // Babies, records, nurses' access and contact marks go with the family (ON DELETE CASCADE).
    await conn.query('DELETE FROM clients WHERE id = ?', [clientId]);
    // The parent's sessions and codes go with the account (ON DELETE CASCADE).
    if (parent) await conn.query('DELETE FROM users WHERE id = ?', [parent.id]);
    return { parent: parent || null };
  });
  if (!gone) throw notFound('client_not_found', 'This family no longer exists. Refresh the page.');
  await logAction(req, 'family_deleted', gone.parent ? `${label}, parent account ${who(gone.parent)}` : label);
  res.json({ deleted: true });
});

adminRouter.delete('/families/:id/contacted/:contactId', async (req, res) => {
  const [r] = await clientsDb.query('DELETE FROM family_contacts WHERE id = ? AND client_id = ?', [Number(req.params.contactId), Number(req.params.id)]);
  if (!r.affectedRows) throw notFound('contact_not_found', 'This mark was already removed. Refresh the page.');
  await logAction(req, 'family_contact_undone', await familyLabel(Number(req.params.id)));
  res.json({ removed: true });
});
