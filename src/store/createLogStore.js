import { create } from 'zustand';
import AsyncStorage from '../lib/storage';
import { uid } from '../utils/formatters';

/**
 * A per-baby list of entries, saved through the sync-aware storage (so it reaches the server
 * like every other record). Used by the diaper, medicine, growth, temperature, breathing, skin
 * and milestone stores.
 *
 * timeOf: when an entry happened, for newest-first order (null keeps the order entries were added).
 * extend: extra or replacement actions, given { get, add, save, current }.
 */
export function createLogStore(type, { timeOf = (l) => l.time || l.createdAt, extend } = {}) {
  const key = (babyId) => `@cw_${type}_${babyId}`;
  const sort = (list) => (timeOf ? list.sort((a, b) => new Date(timeOf(b)) - new Date(timeOf(a))) : list);

  return create((set, get) => {
    const save = async (babyId, list) => {
      set((s) => ({ logs: { ...s.logs, [babyId]: list } }));
      // Saved on the phone at once; the upload to the server carries on in the background
      // (uploads for one list go in order), so the form never waits on a slow network.
      AsyncStorage.setItem(key(babyId), JSON.stringify(list)).catch(() => {});
    };
    // The list as saved. A write before it arrived would save only the new entry, and the sync
    // would then delete every older entry on the server, so it is loaded first.
    const current = async (babyId) => {
      if (!get().logs[babyId]) await get().load(babyId);
      return get().logs[babyId] || [];
    };
    const add = async (babyId, entry) => {
      await save(babyId, sort([entry, ...(await current(babyId))]));
      return entry;
    };

    return {
      logs: {},

      load: async (babyId) => {
        try {
          const json = await AsyncStorage.getItem(key(babyId));
          set((s) => ({ logs: { ...s.logs, [babyId]: sort(json ? JSON.parse(json) : []) } }));
        } catch (_) {}
      },

      addLog: async (babyId, entry) => {
        const now = new Date().toISOString();
        return add(babyId, { id: uid(), babyId, time: now, ...entry, createdAt: now });
      },

      updateLog: async (babyId, id, updates) => {
        await save(babyId, (await current(babyId)).map((l) => (l.id === id ? { ...l, ...updates } : l)));
      },

      removeLog: async (babyId, id) => {
        await save(babyId, (await current(babyId)).filter((l) => l.id !== id));
      },

      getLogs: (babyId) => get().logs[babyId] || [],

      getLastLog: (babyId) => (get().logs[babyId] || [])[0] || null,

      removeBaby: async (babyId) => {
        set((s) => {
          const logs = { ...s.logs };
          delete logs[babyId];
          return { logs };
        });
        await AsyncStorage.removeItem(key(babyId)).catch(() => {});
      },

      reset: () => set({ logs: {} }),

      ...extend?.({ get, add, save, current }),
    };
  });
}
