// Small, fast fingerprint of a record, to detect which ones changed since the last sync.
export function fingerprint(item) {
  const s = JSON.stringify(item);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}

// What one save sends: entries new or changed since the last sync (`synced`: id -> fingerprint),
// the ids that left the list (deleted on the server) and the display order.
export function syncChanges(list, synced) {
  const ids = new Set(list.map((it) => it.id));
  return {
    upsert: list.filter((it) => synced[it.id] !== fingerprint(it)),
    delete: Object.keys(synced).filter((id) => !ids.has(id)),
    order: list.map((it) => it.id),
  };
}
