// The message router: every request from the popup, the dashboard and web pages
// lands here. It is written against an injected `chromeApi` so it can be tested
// in Node without a browser.

import { getActiveProfile, SITE_RULES } from '../lib/schema.js';
import { buildPlan } from '../lib/planner.js';
import { upsertAnswer } from '../lib/answers.js';
import { parseFreeText } from '../lib/parser.js';
import * as AI from '../lib/ai.js';
import { normHost } from '../lib/util.js';

export function createRouter({ vault, chromeApi, now = () => Date.now() }) {
  const isExtensionPage = (sender) =>
    sender?.id === chromeApi.runtime.id && typeof sender.url === 'string' && sender.url.startsWith(chromeApi.runtime.getURL(''));

  // ---------- helpers ----------


  const S = (v, n = 300) => (typeof v === 'string' ? v.slice(0, n) : '');

  function sanitizeDescriptor(d, i) {
    if (!d || typeof d !== 'object') return null;
    const kind = ['text', 'textarea', 'select', 'radio', 'file'].includes(d.kind) ? d.kind : 'text';
    return {
      id: S(d.id, 40) || `f${i}`,
      kind,
      type: S(d.type, 20),
      name: S(d.name),
      idAttr: S(d.idAttr),
      placeholder: S(d.placeholder),
      autocomplete: S(d.autocomplete, 100),
      ariaLabel: S(d.ariaLabel),
      label: S(d.label),
      nearby: S(d.nearby),
      section: S(d.section, 120),
      maxLength: Number.isInteger(d.maxLength) && d.maxLength > 0 && d.maxLength < 1e6 ? d.maxLength : 0,
      options: Array.isArray(d.options)
        ? d.options.slice(0, 600).map((o) => ({ value: S(o?.value, 200), text: S(o?.text, 200), disabled: o?.disabled === true }))
        : [],
    };
  }

  // Short-lived permission to fill protected fields in one tab, earned by re-entering the master password.
  const grants = new Map();
  const GRANT_MS = 2 * 60_000;
  const grantValid = (tabId) => tabId != null && (grants.get(tabId) || 0) > now();

  async function statusFor() {
    const exists = await vault.exists();
    const data = exists ? await vault.peek() : null;
    if (!data) return { exists, unlocked: false };
    const p = getActiveProfile(data);
    return {
      exists,
      unlocked: true,
      activeProfileId: p.id,
      profiles: data.profiles.map((x) => ({ id: x.id, name: x.name })),
      aiReady: AI.configuredProviders(data.settings).length > 0,
    };
  }

  async function openPanelInTab(tabId, frameId) {
    const msg = { type: 'pretxt:open' };
    const opts = frameId != null ? { frameId } : undefined;
    try {
      await chromeApi.tabs.sendMessage(tabId, msg, opts);
      return { ok: true };
    } catch {
      // The page was open before Pre-Txt was installed or updated: inject and retry.
      try {
        await chromeApi.scripting.executeScript({ target: { tabId, allFrames: true }, files: ['src/content/content.js'] });
        await chromeApi.tabs.sendMessage(tabId, msg, opts);
        return { ok: true };
      } catch {
        return { ok: false, error: 'Pre-Txt cannot run on this page. Browser pages and the Chrome Web Store are off limits.' };
      }
    }
  }

  async function fillActiveTab() {
    const [tab] = await chromeApi.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) return { ok: false, error: 'No active tab.' };
    return openPanelInTab(tab.id);
  }

  // ---------- message handlers ----------
  // ext: true  -> only extension pages may call it

  const handlers = {
    // --- status and locking ---
    status: { run: statusFor },

    create: {
      ext: true,
      async run({ password }) {
        await vault.create(password);
        return statusFor();
      },
    },

    unlock: {
      async run({ password }) {
        await vault.unlock(password);
        grants.clear();
        return statusFor();
      },
    },

    lock: {
      ext: true,
      async run() {
        grants.clear();
        await vault.lock();
        return statusFor();
      },
    },

    // Re-check the master password. From a web page's tab this also grants protected-field access for a couple of minutes.
    verify: {
      async run({ password }, sender) {
        const ok = await vault.verify(password);
        if (ok && sender.tab?.id != null) grants.set(sender.tab.id, now() + GRANT_MS);
        return { verified: ok };
      },
    },

    // --- dashboard data ---
    getData: { ext: true, run: async () => ({ data: await vault.read() }) },

    save: {
      ext: true,
      async run({ sections }) {
        if (!sections || typeof sections !== 'object') throw new Error('Nothing to save.');
        await vault.update((d) => {
          if (Array.isArray(sections.profiles)) d.profiles = sections.profiles;
          if (Array.isArray(sections.answers)) d.answers = sections.answers;
          if (sections.settings && typeof sections.settings === 'object') d.settings = sections.settings;
          if (typeof sections.activeProfileId === 'string') d.activeProfileId = sections.activeProfileId;
        });
        return {};
      },
    },

    setActiveProfile: {
      ext: true,
      async run({ id }) {
        await vault.update((d) => {
          if (!d.profiles.some((p) => p.id === id)) throw new Error('Profile not found.');
          d.activeProfileId = id;
        });
        return statusFor();
      },
    },

    changePassword: {
      ext: true,
      async run({ oldPassword, newPassword }) {
        await vault.changePassword(oldPassword, newPassword);
        grants.clear();
        return {};
      },
    },

    exportBackup: { ext: true, run: async () => ({ envelope: await vault.exportEnvelope() }) },

    importBackup: {
      ext: true,
      async run({ envelope, password }) {
        await vault.importEnvelope(envelope, password);
        grants.clear();
        return statusFor();
      },
    },

    erase: {
      ext: true,
      async run() {
        grants.clear();
        await vault.erase();
        return statusFor();
      },
    },

    // --- filling ---
    plan: {
      async run({ descriptors, includeSensitive }, sender) {
        const data = await vault.read();
        const profile = getActiveProfile(data);
        const list = (Array.isArray(descriptors) ? descriptors : [])
          .slice(0, 300)
          .map(sanitizeDescriptor)
          .filter(Boolean);
        const sensitive = includeSensitive === true && grantValid(sender.tab?.id);
        const plan = buildPlan({ profile, descriptors: list, answers: data.answers, includeSensitive: sensitive });
        return {
          plan,
          profile: { id: profile.id, name: profile.name },
          aiReady: AI.configuredProviders(data.settings).length > 0,
          sensitiveGranted: sensitive,
        };
      },
    },

    doc: {
      async run({ id }) {
        const data = await vault.read();
        const doc = getActiveProfile(data).documents.find((x) => x.id === id);
        if (!doc) throw new Error('That document is no longer saved.');
        return { name: doc.name, mime: doc.mime, data: doc.data };
      },
    },

    log: {
      async run({ host, filled, total, auto }) {
        await vault.update((d) => {
          d.fillLog.push({ at: now(), host: S(host, 200), filled: Number(filled) || 0, total: Number(total) || 0, auto: auto === true });
          d.fillLog = d.fillLog.slice(-200);
        });
        return {};
      },
    },

    siteRule: {
      async run({ host }) {
        const data = await vault.peek();
        if (!data) return { locked: true };
        const rule = data.settings.siteRules[normHost(host)] || data.settings.defaultSiteRule;
        return { rule, showPill: data.settings.showPill };
      },
    },

    setSiteRule: {
      async run({ host, rule }) {
        const h = normHost(host);
        if (!h || !SITE_RULES.includes(rule)) throw new Error('Invalid site rule.');
        await vault.update((d) => {
          d.settings.siteRules[h] = rule;
        });
        return {};
      },
    },

    reopen: {
      async run(_msg, sender) {
        if (sender.tab?.id == null) throw new Error('No tab.');
        return openPanelInTab(sender.tab.id);
      },
    },

    fillActiveTab: { ext: true, run: fillActiveTab },

    openOptions: {
      async run({ hash }) {
        const cleanHash = ['welcome', 'profile', 'answers', 'ask', 'import', 'ai', 'sites', 'security', 'about'].includes(hash) ? hash : '';
        const url = chromeApi.runtime.getURL('src/options/options.html') + (cleanHash ? `#${cleanHash}` : '');
        await chromeApi.tabs.create({ url });
        return {};
      },
    },

    // --- answers and AI ---
    answerSave: {
      async run({ question, answer, shortAnswer, source, status, host }) {
        if (typeof question !== 'string' || typeof answer !== 'string') throw new Error('Nothing to save.');
        let id = '';
        await vault.update((d) => {
          id = upsertAnswer(d, {
            question: question.slice(0, 1000),
            answer: answer.slice(0, 10000),
            shortAnswer: typeof shortAnswer === 'string' ? shortAnswer.slice(0, 2000) : undefined,
            source: source === 'ai' ? 'ai' : 'manual',
            status: status === 'approved' ? 'approved' : 'draft',
            host: S(host, 200),
          }).id;
        });
        return { id };
      },
    },

    aiAnswer: {
      async run({ question, maxLength, page }) {
        if (typeof question !== 'string' || !question.trim()) throw new Error('No question given.');
        const data = await vault.read();
        const profile = getActiveProfile(data);
        try {
          const r = await AI.answerFormQuestion(data.settings, profile, {
            question: question.slice(0, 500),
            maxLength: Number.isInteger(maxLength) && maxLength > 0 ? maxLength : 0,
            page: page && typeof page === 'object' ? { title: S(page.title, 200), host: S(page.host, 200), context: S(page.context, 1600) } : null,
          });
          return { result: r };
        } catch (e) {
          return { result: { ok: false, error: e.message } };
        }
      },
    },

    aiAsk: {
      ext: true,
      async run({ question, grounded }) {
        const data = await vault.read();
        try {
          return { result: await AI.askQuestion(data.settings, getActiveProfile(data), { question: S(question, 2000), grounded: grounded !== false }) };
        } catch (e) {
          return { result: { ok: false, error: e.message } };
        }
      },
    },

    aiParse: {
      ext: true,
      async run({ text }) {
        const data = await vault.read();
        try {
          const r = await AI.parseWithAI(data.settings, S(text, 20000));
          return { result: { ok: true, imported: r.imported, provider: r.provider } };
        } catch (e) {
          return { result: { ok: false, error: e.message } };
        }
      },
    },

    // Tests one provider using the settings currently saved in the vault.
    aiTest: {
      ext: true,
      async run({ provider }) {
        const data = await vault.read();
        try {
          const r = await AI.complete(data.settings, { system: 'Reply with the single word OK.', user: 'ping', maxTokens: 20, temperature: 0 }, { only: provider });
          return { result: { ok: true, provider: r.provider, model: r.model, sample: r.text.slice(0, 80) } };
        } catch (e) {
          return { result: { ok: false, error: e.message } };
        }
      },
    },

    parseLocal: { ext: true, run: async ({ text }) => ({ imported: parseFreeText(S(text, 50000)) }) },
  };


  async function handle(msg, sender) {
    const h = msg && typeof msg.type === 'string' ? handlers[msg.type] : null;
    if (!h) return null;
    if (h.ext && !isExtensionPage(sender)) return { ok: false, error: 'Not allowed from this context.', code: 'forbidden' };
    try {
      const r = await h.run(msg, sender);
      return { ok: true, ...(r || {}) };
    } catch (e) {
      return { ok: false, error: e?.message || String(e), code: e?.code };
    }
  }

  return {
    handle,
    has: (msg) => !!(msg && typeof msg.type === 'string' && handlers[msg.type]),
    openPanelInTab,
    fillActiveTab,
    revokeGrant: (tabId) => grants.delete(tabId),
  };
}
