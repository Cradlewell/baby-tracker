import { createLogStore } from './createLogStore';
import { uid, toKg, KG_PER_LB } from '../utils/formatters';

// Newest measurement first, by the date it was taken.
export const useGrowthStore = createLogStore('growth', {
  timeOf: (l) => l.date || l.createdAt,
  extend: ({ get, add }) => ({
    addEntry: (babyId, entry) => add(babyId, {
      id: uid(),
      babyId,
      weight: entry.weight || null,
      height: entry.height || null,
      headCirc: entry.headCirc || null,
      unit: entry.unit || 'kg',
      heightUnit: 'cm',
      notes: entry.notes || '',
      date: entry.date || new Date().toISOString(),
      createdAt: new Date().toISOString(),
    }),

    getLatest: (babyId) => (get().logs[babyId] || [])[0] || null,

    // Weight entries, oldest → newest, all converted to kg so kg and lbs can be compared.
    getWeightSeriesKg: (babyId) =>
      (get().logs[babyId] || [])
        .filter((l) => toKg(l.weight, l.unit))
        .map((l) => ({ id: l.id, date: l.date || l.createdAt, kg: toKg(l.weight, l.unit) }))
        .reverse(),

    // Gain between the first and latest weigh-in, expressed in the latest entry's unit.
    getWeightGain: (babyId) => {
      const series = get().getWeightSeriesKg(babyId);
      if (series.length < 2) return null;
      const first = series[0];
      const last = series[series.length - 1];
      const latestUnit = (get().logs[babyId] || []).find((l) => toKg(l.weight, l.unit))?.unit || 'kg';
      const gainKg = last.kg - first.kg;
      const gain = latestUnit === 'lbs' ? gainKg / KG_PER_LB : gainKg;
      return {
        gain: gain.toFixed(2),
        unit: latestUnit,
        daysDiff: Math.max(0, Math.round((new Date(last.date) - new Date(first.date)) / 86400000)),
      };
    },
  }),
});
