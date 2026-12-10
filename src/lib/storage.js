// Tiny async key/value adapters. The vault only talks to this interface,
// so it runs on chrome.storage in the browser and on a Map in unit tests.

export function chromeArea(area) {
  return {
    async get(key) {
      const r = await area.get(key);
      return r[key];
    },
    async set(key, value) {
      await area.set({ [key]: value });
    },
    async remove(key) {
      await area.remove(key);
    },
  };
}

export function memoryArea() {
  const m = new Map();
  return {
    async get(key) {
      return m.has(key) ? structuredClone(m.get(key)) : undefined;
    },
    async set(key, value) {
      m.set(key, structuredClone(value));
    },
    async remove(key) {
      m.delete(key);
    },
  };
}
