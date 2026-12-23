// Remembers fetched places in this browser, so going back to one is instant and works offline.
const KEEP = 12,
  DAYS = 30;
const open = () =>
  new Promise((ok, no) => {
    const r = indexedDB.open('liveable-city', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('places', { keyPath: 'key' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
const ask = (r) =>
  new Promise((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error);
  });
export const keyOf = (lat, lon) => lat.toFixed(4) + ',' + lon.toFixed(4);

export async function recall(key) {
  try {
    const row = await ask((await open()).transaction('places').objectStore('places').get(key));
    return row && Date.now() - row.at < DAYS * 864e5 ? row.data : null;
  } catch {
    return null;
  }
}
export async function remember(key, data) {
  try {
    const s = (await open()).transaction('places', 'readwrite').objectStore('places');
    s.put({ key, data, at: Date.now() });
    const all = await ask(s.getAll());
    for (const old of all.sort((a, b) => b.at - a.at).slice(KEEP)) s.delete(old.key);
  } catch {
    /* private window: carry on without saving */
  }
}
