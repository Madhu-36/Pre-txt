// Pre-Txt service worker: wires Chrome events to the router and the vault.

import { createVault } from '../lib/vault.js';
import { chromeArea } from '../lib/storage.js';
import { createRouter } from './router.js';

const vault = createVault({
  local: chromeArea(chrome.storage.local),
  session: chromeArea(chrome.storage.session),
});
const router = createRouter({ vault, chromeApi: chrome });
const { openPanelInTab, fillActiveTab, revokeGrant } = router;

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!router.has(msg)) return false; // not ours (e.g. messages we send to content scripts)
  router.handle(msg, sender).then(sendResponse, () => sendResponse({ ok: false, error: 'Unexpected error.' }));
  return true;
});

// ---------- keyboard shortcut, context menu, auto-lock ----------

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== 'fill-page') return;
  if (tab?.id) await openPanelInTab(tab.id);
  else await fillActiveTab();
});

function setupMenus() {
  const ignoreErr = () => void chrome.runtime.lastError;
  chrome.contextMenus.removeAll(() => {
    ignoreErr();
    chrome.contextMenus.create({ id: 'pretxt-fill-page', title: 'Fill this page with Pre-Txt', contexts: ['page', 'frame'] }, ignoreErr);
    chrome.contextMenus.create({ id: 'pretxt-fill-field', title: 'Fill this field with Pre-Txt', contexts: ['editable'] }, ignoreErr);
  });
}

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'pretxt-fill-page') {
    await openPanelInTab(tab.id);
  } else if (info.menuItemId === 'pretxt-fill-field') {
    const opts = info.frameId != null ? { frameId: info.frameId } : undefined;
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'pretxt:fill-field' }, opts);
    } catch {
      await openPanelInTab(tab.id, info.frameId);
    }
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  revokeGrant(tabId);
});

chrome.runtime.onInstalled.addListener(({ reason }) => {
  setupMenus();
  if (reason === 'install') chrome.tabs.create({ url: chrome.runtime.getURL('src/options/options.html#welcome') });
});

chrome.runtime.onStartup.addListener(() => {
  setupMenus();
  vault.checkAutoLock().catch(() => {});
});

chrome.alarms.create('pretxt-autolock', { periodInMinutes: 1 });
chrome.alarms.onAlarm.addListener((a) => {
  if (a.name === 'pretxt-autolock') vault.checkAutoLock().catch(() => {});
});
