// The app's own monthly report, for the admin dashboard. Built into public/admin/report.js with
// `npm run build:admin`. It prepares the data exactly like the app (src/lib/reportPdf.js) and
// calls the same monthReportHtml, so the admin's PDF is the same report a parent or nurse saves.
import { addDays, differenceInCalendarDays, format, isSameDay, startOfDay } from 'date-fns';
import { monthReportHtml, monthRange } from '../../src/lib/monthReport';
import { monthSummary } from '../../src/lib/monthSummary';
import { recentActivity } from '../../src/lib/recentActivity';
import { parseDob } from '../../src/utils/formatters';
import { buildDailyData, dailyReportHtml, reportName } from '../../src/lib/dailyReport';
import { healthCheck } from '../../src/lib/healthCheck';

const OTHER = ['temp-', 'breath-', 'skin-', 'growth-', 'ms-'];

/**
 * baby: { id, name, dob, ... }; records: { feeding, sleep, diaper, medicine, growth, vaccination,
 * temperature, breathing, skin, milestone } (arrays as saved by the app); month: a Date in it.
 * Returns { html, name } or { empty: 'reason' } when nothing was recorded that month.
 */
function buildMonthReport({ baby, records, month }) {
  const r = (k) => records[k] || [];
  const data = {
    feeds: r('feeding'), sleeps: r('sleep'), diapers: r('diaper'), medicines: r('medicine'),
    growth: r('growth'), vaccines: r('vaccination'), temps: r('temperature'), breaths: r('breathing'), skin: r('skin'),
  };
  const range = monthRange({ month, ...data });
  const summary = monthSummary({
    ...data, end: range.endDay, dob: baby.dob, rangeDays: differenceInCalendarDays(range.endDay, range.startDay) + 1,
  });
  const from = range.startDay.getTime();
  const until = addDays(range.endDay, 1).getTime();
  const entries = recentActivity({
    babyId: baby.id, feeds: data.feeds, sleeps: data.sleeps, diapers: data.diapers, medicines: data.medicines,
    growth: data.growth, vaccines: data.vaccines, temperatures: data.temps, breathing: data.breaths,
    skin: data.skin, milestones: r('milestone'), limit: Infinity,
  }).filter((e) => e.at >= from && e.at < until && !e.key.endsWith('-now')).reverse();
  const monthLabel = format(range.month, 'MMMM yyyy');
  if (!entries.length) return { empty: `${baby.name || 'This baby'} has nothing recorded for ${monthLabel}.` };

  const html = monthReportHtml({
    baby, month, now: new Date(),
    feeds: data.feeds, sleeps: data.sleeps, diapers: data.diapers, medicines: data.medicines, vaccines: data.vaccines,
    others: entries.filter((e) => OTHER.some((k) => e.key.startsWith(k))),
    overdue: summary.vaccines.overdue,
  });
  // The same file name the app gives it, e.g. "Cradlewell_Asha_October 2026".
  const name = reportName(baby, monthLabel).replace(/[\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
  return { html, name };
}

/** The app's daily report for the day `day` falls on. Returns { html, name } or { empty }. */
function buildDayReport({ baby, records, day }) {
  const r = (k) => records[k] || [];
  const start = startOfDay(day);
  const from = start.getTime();
  const until = isSameDay(start, new Date()) ? Infinity : addDays(start, 1).getTime();
  const entries = recentActivity({
    babyId: baby.id, feeds: r('feeding'), sleeps: r('sleep'), diapers: r('diaper'), medicines: r('medicine'),
    growth: r('growth'), vaccines: r('vaccination'), temperatures: r('temperature'), breathing: r('breathing'),
    skin: r('skin'), milestones: r('milestone'), limit: Infinity,
  }).filter((e) => e.at >= from && e.at < until && !e.key.endsWith('-now')).reverse();
  if (!entries.length) return { empty: `${baby.name || 'This baby'} has nothing recorded on ${format(start, 'd MMMM yyyy')}.` };
  const html = dailyReportHtml({
    baby, day: start, now: new Date(),
    feeds: r('feeding'), sleeps: r('sleep'), diapers: r('diaper'), medicines: r('medicine'), vaccines: r('vaccination'),
    others: entries.filter((e) => OTHER.some((k) => e.key.startsWith(k))),
  });
  const name = reportName(baby, format(start, 'd MMM yyyy')).replace(/[\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim();
  return { html, name };
}

/**
 * The day's totals for the admin's summary strip, counted the same way as the daily report.
 * Returns { lists, breastMin, bottleMl, feeds, breast, bottle, sleepSecs, sleeps, diapers, wet, dirty, meds, skipped, temp, temps, weight }.
 */
function daySummary({ records, day }) {
  const r = (k) => records[k] || [];
  const start = startOfDay(day);
  const d = buildDailyData({
    day: start, now: new Date(), feeds: r('feeding'), sleeps: r('sleep'), diapers: r('diaper'), medicines: r('medicine'), vaccines: r('vaccination'),
  });
  const from = start.getTime(); const until = addDays(start, 1).getTime();
  const inDay = (v) => { const x = new Date(v).getTime(); return x >= from && x < until; };
  const temps = r('temperature').filter((l) => inDay(l.time) && l.celsius != null).sort((a, b) => new Date(a.time) - new Date(b.time));
  const weights = r('growth').filter((l) => l.weight && inDay(l.createdAt || l.date));
  const given = d.meds.filter((m) => !m.skipped).length;
  return {
    // Each entry of the day, for the admin's per-category chart and table (minutes, mL, ms times).
    lists: {
      breast: d.breast.map((f) => ({ at: f.at, left: f.left, right: f.right })),
      bottle: d.bottle.map((f) => ({ at: f.at, min: f.min, ml: f.ml })),
      sleep: d.sleepParts.map(([a, b]) => ({ at: a, end: b })),
      diaper: d.diapers.map((x) => ({ at: x.at, type: x.type })),
    },
    breastMin: d.s.breastLeft + d.s.breastRight, bottleMl: d.s.bottleMl,
    feeds: d.breast.length + d.bottle.length, breast: d.breast.length, bottle: d.bottle.length,
    sleepSecs: d.s.sleepSecs, sleeps: d.sleepParts.length,
    diapers: d.diapers.length, wet: d.s.wet + d.s.both, dirty: d.s.stool + d.s.both,
    meds: given, skipped: d.meds.length - given,
    temp: temps.length ? Math.max(...temps.map((l) => Number(l.celsius))) : null, temps: temps.length,
    weight: weights.length ? `${weights[weights.length - 1].weight} ${weights[weights.length - 1].unit || 'kg'}` : null,
  };
}

/**
 * The month's totals for the admin's summary strip: daySummary for every day of the report's
 * period (as monthRange gives it), added up. lists hold one row per day that has that kind of entry.
 * Also returns days (days in the period) and sleepDays (days with sleep, for the daily average).
 */
function monthTotals({ records, month }) {
  const r = (k) => records[k] || [];
  const range = monthRange({ month, feeds: r('feeding'), sleeps: r('sleep'), diapers: r('diaper'), medicines: r('medicine') });
  const days = [];
  for (let d = range.startDay; d <= range.endDay; d = addDays(d, 1)) days.push({ at: d.getTime(), ...daySummary({ records, day: d }) });
  const sum = (k) => days.reduce((s, x) => s + x[k], 0);
  const temps = days.filter((x) => x.temp != null);
  const weighed = days.filter((x) => x.weight);
  const sleepDays = days.filter((x) => x.sleeps).length;
  return {
    lists: {
      breast: days.filter((x) => x.breast).map((x) => ({ at: x.at, n: x.breast, left: x.lists.breast.reduce((s, e) => s + e.left, 0), right: x.lists.breast.reduce((s, e) => s + e.right, 0) })),
      bottle: days.filter((x) => x.bottle).map((x) => ({ at: x.at, n: x.bottle, min: x.lists.bottle.reduce((s, e) => s + e.min, 0), ml: x.bottleMl })),
      sleep: days.filter((x) => x.sleeps).map((x) => ({ at: x.at, n: x.sleeps, secs: x.sleepSecs })),
      diaper: days.filter((x) => x.diapers).map((x) => ({ at: x.at, n: x.diapers, wet: x.wet, dirty: x.dirty })),
    },
    days: days.length, sleepDays,
    breastMin: sum('breastMin'), bottleMl: sum('bottleMl'),
    feeds: sum('feeds'), breast: sum('breast'), bottle: sum('bottle'),
    sleepSecs: sum('sleepSecs'), sleeps: sum('sleeps'),
    diapers: sum('diapers'), wet: sum('wet'), dirty: sum('dirty'),
    meds: sum('meds'), skipped: sum('skipped'),
    temp: temps.length ? Math.max(...temps.map((x) => x.temp)) : null, temps: sum('temps'),
    weight: weighed.length ? weighed[weighed.length - 1].weight : null,
  };
}

window.CradlewellReport = { buildMonthReport, buildDayReport, daySummary, monthTotals, parseDob, healthCheck };
