// The vault owns the encrypted data. Only the background service worker uses it;
// every other part of the extension talks to it through messages.
//
//  chrome.storage.local   -> the encrypted envelope (safe at rest)
//  chrome.storage.session -> the unlock key + activity timestamp (memory only,
//                            cleared when the browser closes)

import * as C from './crypto.js';
import { emptyVaultData, normalizeVaultData } from './schema.js';

const K_ENV = 'pretxt.vault';
const K_KEY = 'pretxt.key';
const K_META = 'pretxt.meta';

export class VaultError extends Error {
  constructor(code, message) {
    super(message || code);
    this.code = code;
  }
}

function assertPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 8 || !/\S/.test(pw)) {
    throw new VaultError('weak-password', 'Use a master password with at least 8 non-space characters.');
  }
}

export function createVault({ local, session, now = () => Date.now(), iterations = C.PBKDF2_ITERATIONS }) {
  let cache = null; // { data, key, env }
  let queue = Promise.resolve();

  const serialize = (fn) => {
    const run = queue.then(fn);
    queue = run.catch(() => {});
    return run;
  };

  const getEnv = async () => (await local.get(K_ENV)) ?? null;

  async function touch(minutes) {
    const meta = (await session.get(K_META)) || {};
    await session.set(K_META, { minutes: minutes ?? meta.minutes ?? 15, lastActive: now() });
  }

  async function lockInternal() {
    cache = null;
    await session.remove(K_KEY);
    await session.remove(K_META);
  }

  async function expired() {
    const meta = await session.get(K_META);
    if (!meta || !meta.minutes) return false; // 0 minutes = never auto-lock
    return now() - meta.lastActive > meta.minutes * 60_000;
  }

  // Returns { data, key, env } when unlocked, otherwise null.
  async function load() {
    if (await expired()) {
      await lockInternal();
      return null;
    }
    if (cache) return cache;
    const env = await getEnv();
    if (!env) return null;
    const b64 = await session.get(K_KEY);
    if (!b64) return null;
    try {
      const key = await C.importKey(b64);
      const data = normalizeVaultData(await C.openWithKey(key, env));
      cache = { data, key, env };
      return cache;
    } catch {
      await lockInternal();
      return null;
    }
  }

  async function startSession(data, key, env) {
    cache = { data, key, env };
    await session.set(K_KEY, await C.exportKey(key));
    await touch(data.settings.autoLockMinutes);
  }

  return {
    async exists() {
      return !!(await getEnv());
    },

    async isUnlocked() {
      return serialize(async () => !!(await load()));
    },

    create(password) {
      return serialize(async () => {
        if (await getEnv()) throw new VaultError('exists', 'A vault already exists.');
        assertPassword(password);
        const data = emptyVaultData();
        const { env, key } = await C.createEnvelope(password, data, iterations);
        await local.set(K_ENV, env);
        await startSession(data, key, env);
        return data;
      });
    },

    unlock(password) {
      return serialize(async () => {
        const env = await getEnv();
        if (!env) throw new VaultError('no-vault', 'No vault yet. Create one first.');
        if (typeof password !== 'string' || !password) throw new VaultError('wrong-password', 'Wrong master password.');
        let opened;
        try {
          opened = await C.openEnvelope(password, env);
        } catch (e) {
          throw new VaultError('wrong-password', 'Wrong master password.');
        }
        await startSession(normalizeVaultData(opened.data), opened.key, env);
        return true;
      });
    },

    lock() {
      return serialize(lockInternal);
    },

    // Re-checks the master password without changing the unlocked state.
    async verify(password) {
      const env = await getEnv();
      if (!env || typeof password !== 'string') return false;
      try {
        await C.openEnvelope(password, env);
        return true;
      } catch {
        return false;
      }
    },

    // Like read(), but returns null when locked and does not count as activity
    // (used for status checks, so they never keep the vault unlocked).
    peek() {
      return serialize(async () => {
        const c = await load();
        return c ? c.data : null;
      });
    },

    // Returns the live data object. Callers must not mutate it; use update().
    read() {
      return serialize(async () => {
        const c = await load();
        if (!c) throw new VaultError('locked', 'Pre-Txt is locked.');
        await touch();
        return c.data;
      });
    },

    // mutator(draft) edits a copy; the result is normalised, encrypted and saved.
    update(mutator) {
      return serialize(async () => {
        const c = await load();
        if (!c) throw new VaultError('locked', 'Pre-Txt is locked.');
        const draft = structuredClone(c.data);
        await mutator(draft);
        const data = normalizeVaultData(draft);
        const env = await C.sealWithKey(c.key, c.env, data);
        await local.set(K_ENV, env); // if this throws (quota), the cache stays on the old data
        cache = { data, key: c.key, env };
        await touch(data.settings.autoLockMinutes);
        return data;
      });
    },

    changePassword(oldPassword, newPassword) {
      return serialize(async () => {
        const c = await load();
        if (!c) throw new VaultError('locked', 'Pre-Txt is locked.');
        if (typeof oldPassword !== 'string' || !oldPassword) {
          throw new VaultError('wrong-password', 'The current master password is wrong.');
        }
        try {
          await C.openEnvelope(oldPassword, c.env);
        } catch {
          throw new VaultError('wrong-password', 'The current master password is wrong.');
        }
        assertPassword(newPassword);
        const { env, key } = await C.createEnvelope(newPassword, c.data, iterations);
        await local.set(K_ENV, env);
        await startSession(c.data, key, env);
        return true;
      });
    },

    // The encrypted backup is simply the stored envelope.
    exportEnvelope: getEnv,

    importEnvelope(env, password) {
      return serialize(async () => {
        if (!C.isEnvelope(env)) throw new VaultError('bad-backup', 'That file is not a Pre-Txt backup.');
        let opened;
        try {
          opened = await C.openEnvelope(password, env);
        } catch {
          throw new VaultError('wrong-password', 'Wrong password for this backup.');
        }
        await local.set(K_ENV, env);
        await startSession(normalizeVaultData(opened.data), opened.key, env);
        return true;
      });
    },

    erase() {
      return serialize(async () => {
        await local.remove(K_ENV);
        await lockInternal();
      });
    },

    checkAutoLock() {
      return serialize(async () => {
        if (await expired()) await lockInternal();
      });
    },
  };
}
