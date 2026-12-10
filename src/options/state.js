// Shared dashboard state with debounced autosave.
// The vault lives in the service worker; this page keeps a working copy and
// sends back only the sections that changed.

import { call } from '../ui/api.js';
import { getActiveProfile } from '../lib/schema.js';

export const state = {
  status: null, // { exists, unlocked, ... }
  data: null, // full decrypted vault data (working copy)
  viewProfileId: null,
  dirty: new Set(), // 'profiles' | 'answers' | 'settings' | 'activeProfileId'
  saving: false,
  saveError: '',
  saveErrorCode: '',
  listeners: { saveStatus: () => {}, locked: () => {} },
};

let timer = 0;
let chain = Promise.resolve();

export function markDirty(section) {
  state.dirty.add(section);
  state.saveError = '';
  state.listeners.saveStatus();
  clearTimeout(timer);
  timer = setTimeout(flush, 700);
}

export function flush() {
  clearTimeout(timer);
  chain = chain.then(async () => {
    if (!state.dirty.size || !state.data) return;
    const sections = {};
    for (const s of state.dirty) sections[s] = state.data[s];
    const sent = [...state.dirty];
    state.dirty.clear();
    state.saving = true;
    state.listeners.saveStatus();
    try {
      await call('save', { sections });
      state.saveError = '';
      state.saveErrorCode = '';
    } catch (e) {
      sent.forEach((s) => state.dirty.add(s)); // keep the edits so nothing is lost
      state.saveError = e.message;
      state.saveErrorCode = e.code || '';
      if (e.code === 'locked') state.listeners.locked();
    } finally {
      state.saving = false;
      state.listeners.saveStatus();
    }
  });
  return chain;
}

export async function reload() {
  const { data } = await call('getData');
  state.data = data;
  if (!data.profiles.some((p) => p.id === state.viewProfileId)) state.viewProfileId = data.activeProfileId;
  return data;
}

export function viewProfile() {
  return state.data.profiles.find((p) => p.id === state.viewProfileId) || getActiveProfile(state.data);
}

export async function refreshStatus() {
  state.status = await call('status');
  return state.status;
}
