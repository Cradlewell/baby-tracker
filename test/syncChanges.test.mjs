// The app's sync decides what the server deletes: run with `npm test`.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fingerprint, syncChanges } from '../src/lib/syncChanges.js';

const a = { id: 'a', ml: 60 };
const b = { id: 'b', ml: 90 };
const synced = { a: fingerprint(a), b: fingerprint(b) };

test('only new or edited entries are sent', () => {
  const c = { id: 'c', ml: 30 };
  const changes = syncChanges([c, a, { ...b, ml: 100 }], synced);
  assert.deepEqual(changes.upsert.map((x) => x.id), ['c', 'b']);
  assert.deepEqual(changes.delete, []);
  assert.deepEqual(changes.order, ['c', 'a', 'b']);
});

test('an entry removed from the list is deleted on the server', () => {
  assert.deepEqual(syncChanges([a], synced).delete, ['b']);
});

// Why the stores load a list before writing to it: a list built before the download arrived
// holds only the new entry, and saving it deletes everything synced before.
test('saving a list that was never loaded deletes every older entry', () => {
  assert.deepEqual(syncChanges([{ id: 'new' }], synced).delete, ['a', 'b']);
});
