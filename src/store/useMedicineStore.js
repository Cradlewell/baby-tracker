import { createLogStore } from './createLogStore';
import { uid } from '../utils/formatters';

// The next dose still to come for each medicine: the newest log of each medicine that has a
// reminder that was not stopped. Logging a new dose of the same medicine replaces it.
export function upcomingDoses(logs) {
  const seen = new Set();
  const out = [];
  for (const l of logs) {
    const k = (l.name || '').trim().toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    if (l.nextDoseAt && !l.reminderOff) out.push(l);
  }
  return out.sort((a, b) => new Date(a.nextDoseAt) - new Date(b.nextDoseAt));
}

// Newest dose first, in the order they were logged.
export const useMedicineStore = createLogStore('medicine', {
  timeOf: null,
  extend: ({ add, save, current }) => ({
    addLog: (babyId, entry) => add(babyId, {
      id: uid(),
      babyId,
      name: entry.name.trim(),
      dose: entry.dose,
      unit: entry.unit || 'ml',
      status: entry.status || 'given',
      notes: entry.notes || '',
      time: entry.time || new Date().toISOString(),
      // Next-dose reminder: hours until the next dose and when that is (null = no reminder).
      intervalHours: entry.intervalHours || null,
      nextDoseAt: entry.nextDoseAt || null,
      reminderOff: false,
      createdAt: new Date().toISOString(),
    }),

    // Stops the next-dose reminder of one log (the dose itself stays in the history).
    stopReminder: async (babyId, logId) => {
      await save(babyId, (await current(babyId)).map((l) => (l.id === logId ? { ...l, reminderOff: true } : l)));
    },
  }),
});
