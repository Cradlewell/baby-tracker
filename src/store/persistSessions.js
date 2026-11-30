import AsyncStorage from '../lib/storage';

// Saves the running timers (feeds, sleeps) so they survive an app restart; none left removes the key.
export function persistSessions(key, sessions) {
  const op = Object.keys(sessions).length
    ? AsyncStorage.setItem(key, JSON.stringify(sessions))
    : AsyncStorage.removeItem(key);
  op.catch(() => {});
}
