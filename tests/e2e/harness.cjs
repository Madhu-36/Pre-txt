'use strict';
// Integration harness. The extension's real content script, popup and dashboard
// run in real Chromium pages; their chrome.* calls are bridged to the real
// background router and vault running in Node. What this does NOT exercise is
// Chrome's own extension machinery (manifest parsing, service-worker lifecycle,
// permission prompts), so load the unpacked extension by hand as a final check.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const ROOT = path.resolve(__dirname, '../..');
const PAGES = path.join(__dirname, 'pages');
const EXT_ORIGIN = 'chrome-extension://abc/';

function loadPlaywright() {
  for (const p of ['playwright', '/opt/npm-tools/node_modules/playwright']) {
    try {
      return require(p);
    } catch {
      /* try next */
    }
  }
  throw new Error('Playwright is not installed. Run "npm install" first.');
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.json': 'application/json' };

const SHIM = () => {
  if (window.__pretxtShim) return;
  window.__pretxtShim = true;
  const listeners = [];
  const bridge = (m) => window.__pretxtBridge(m);
  window.chrome = {
    runtime: {
      id: 'abc',
      lastError: undefined,
      sendMessage(msg, cb) {
        bridge(msg).then(
          (r) => cb && cb(r === null ? undefined : r),
          (e) => {
            window.chrome.runtime.lastError = { message: String((e && e.message) || e) };
            try {
              cb && cb(undefined);
            } finally {
              window.chrome.runtime.lastError = undefined;
            }
          },
        );
      },
      onMessage: { addListener: (fn) => listeners.push(fn) },
      getURL: (p) => `chrome-extension://abc/${p}`,
      getManifest: () => ({ version: '0.1.0' }),
      openOptionsPage: () => bridge({ type: '__openOptions' }),
    },
    storage: { onChanged: { addListener() {} } },
    tabs: {
      query: () => bridge({ type: '__activeTab' }).then((t) => [t]),
      create: (o) => bridge({ type: '__openUrl', url: o.url }),
    },
    permissions: { contains: async () => true, request: async () => true },
  };
  window.__deliver = (msg) => {
    let any = false;
    for (const l of listeners) {
      any = true;
      try {
        l(msg, {}, () => {});
      } catch {
        /* a listener threw */
      }
    }
    return any;
  };
};

async function createEnv({ headless = true } = {}) {
  const { chromium } = loadPlaywright();
  const imp = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
  const { createVault } = await imp('src/lib/vault.js');
  const { createRouter } = await imp('src/background/router.js');
  const { memoryArea } = await imp('src/lib/storage.js');

  const env = {
    pages: new Map(),
    nextTab: 1,
    activeTab: 0,
    opened: [],
    mockAI: { requests: [], reply: () => 'Mock answer from the test server.' , fail: false },
    time: Date.now(),
  };

  // --- static + mock AI server ---
  env.server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    if (req.method === 'POST' && url.pathname === '/mockai/v1/chat/completions') {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        env.mockAI.requests.push(JSON.parse(body));
        if (env.mockAI.fail) {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'mock failure' } }));
        }
        const content = env.mockAI.reply(JSON.parse(body));
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content } }] }));
      });
      return;
    }
    let file;
    if (url.pathname.startsWith('/ext/')) {
      const rel = decodeURIComponent(url.pathname.slice(5));
      if (!/^(src|icons)\//.test(rel) && rel !== 'manifest.json') return void (res.writeHead(404), res.end());
      file = path.join(ROOT, rel);
    } else file = path.join(PAGES, decodeURIComponent(url.pathname === '/' ? '/job.html' : url.pathname));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) return void (res.writeHead(404), res.end('not found'));
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream' });
    res.end(fs.readFileSync(file));
  });
  await new Promise((r) => env.server.listen(0, '127.0.0.1', r));
  env.port = env.server.address().port;
  env.base = `http://127.0.0.1:${env.port}`;

  // --- background router with a fake chrome API that talks to the real pages ---
  const chromeApi = {
    runtime: { id: 'abc', getURL: (p) => EXT_ORIGIN + p },
    tabs: {
      async sendMessage(tabId, msg) {
        const page = env.pages.get(tabId);
        if (!page) throw new Error('No such tab');
        let delivered = false;
        for (const frame of page.frames()) {
          try {
            if (await frame.evaluate((m) => (window.__deliver ? window.__deliver(m) : false), msg)) delivered = true;
          } catch {
            /* frame navigated away */
          }
        }
        if (!delivered) throw new Error('Receiving end does not exist.');
      },
      async query() {
        return [{ id: env.activeTab }];
      },
      async create({ url }) {
        env.opened.push(url);
      },
    },
    scripting: {
      async executeScript({ target, files }) {
        const page = env.pages.get(target.tabId);
        for (const frame of page.frames()) await frame.addScriptTag({ path: path.join(ROOT, files[0]) });
      },
    },
  };
  env.vault = createVault({ local: memoryArea(), session: memoryArea(), iterations: 1000, now: () => env.time });
  env.router = createRouter({ vault: env.vault, chromeApi, now: () => env.time });

  // --- browser ---
  env.browser = await chromium.launch({ headless });
  env.ctx = await env.browser.newContext({ viewport: { width: 1280, height: 900 } });
  await env.ctx.addInitScript(SHIM);
  await env.ctx.exposeBinding('__pretxtBridge', async ({ frame, page }, msg) => {
    if (msg && msg.type === '__openOptions') return void env.opened.push('options');
    if (msg && msg.type === '__openUrl') return void env.opened.push(msg.url);
    if (msg && msg.type === '__activeTab') {
      const p = env.pages.get(env.activeTab);
      return { id: env.activeTab, url: p ? p.url() : '' };
    }
    const url = frame.url();
    const ext = url.startsWith(`${env.base}/ext/`);
    const sender = ext
      ? { id: 'abc', url: EXT_ORIGIN + url.slice(`${env.base}/ext/`.length).split('#')[0] }
      : { id: 'abc', url, tab: { id: page.__tabId } };
    return env.router.handle(msg, sender);
  });

  // --- helpers ---
  env.send = (msg) => env.router.handle(msg, { id: 'abc', url: `${EXT_ORIGIN}src/options/options.html` });

  env.seed = async (profile = seedProfile()) => {
    await env.send({ type: 'create', password: 'master-password' });
    await env.send({ type: 'save', sections: { profiles: [profile], activeProfileId: profile.id } });
  };

  env.setSettings = async (mutate) => {
    const { data } = await env.send({ type: 'getData' });
    mutate(data.settings);
    await env.send({ type: 'save', sections: { settings: data.settings } });
  };

  env.getData = async () => (await env.send({ type: 'getData' })).data;

  // Opens a web page as a browser tab and injects the content script into every frame (like document_idle).
  env.tab = async (route, { content = true, wait = true } = {}) => {
    const page = await env.ctx.newPage();
    page.__tabId = env.nextTab++;
    env.pages.set(page.__tabId, page);
    env.activeTab = page.__tabId;
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(`console: ${m.text()}`));
    await page.goto(env.base + route, { waitUntil: 'load' });
    if (content) {
      for (const frame of page.frames()) {
        if (!frame.url().startsWith('http')) continue;
        await frame.waitForLoadState('load');
        await frame.addScriptTag({ path: path.join(ROOT, 'src/content/content.js') });
      }
    }
    if (wait) await page.waitForTimeout(50);
    return page;
  };

  // Opens an extension page (popup / dashboard) with the chrome.* shim.
  env.extPage = async (rel) => {
    const page = await env.ctx.newPage();
    page.__tabId = env.nextTab++;
    page.errors = [];
    page.on('pageerror', (e) => page.errors.push(`pageerror: ${e.message}`));
    page.on('console', (m) => m.type() === 'error' && page.errors.push(`console: ${m.text()}`));
    await page.goto(`${env.base}/ext/${rel}`, { waitUntil: 'load' });
    return page;
  };

  env.openPanel = async (page) => {
    const r = await env.router.openPanelInTab(page.__tabId);
    if (!r.ok) throw new Error(r.error);
  };

  env.close = async () => {
    await env.browser.close();
    await new Promise((r) => env.server.close(r));
  };

  return env;
}

// A realistic profile that exercises every field type.
function seedProfile() {
  const pdf = Buffer.from('%PDF-1.1\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n').toString('base64');
  return {
    id: 'p1',
    name: 'Personal',
    fields: {
      namePrefix: 'Ms',
      firstName: 'Ada',
      middleName: 'Augusta',
      lastName: 'Lovelace',
      dateOfBirth: '1990-05-17',
      gender: 'Female',
      nationality: 'British',
      summary: 'Mathematician and writer who loves clear explanations.',
      skills: 'Analysis, Algorithms, Technical writing',
      workAuthorization: 'Yes',
      requiresSponsorship: 'No',
      passportNumber: 'X1234567',
    },
    emails: [
      { id: 'e1', value: 'ada.personal@example.com', label: 'Personal' },
      { id: 'e2', value: 'ada@example.com', label: 'Main', isDefault: true },
    ],
    phones: [{ id: 'ph1', value: '+1 (555) 123-4567', label: 'Mobile', isDefault: true }],
    addresses: [{ id: 'a1', label: 'Home', line1: '12 Analytical Street', line2: 'Apt 4', city: 'Springfield', state: 'CA', postalCode: '90210', country: 'United States', isDefault: true }],
    links: [
      { id: 'l1', kind: 'linkedin', url: 'https://linkedin.com/in/ada-lovelace' },
      { id: 'l2', kind: 'github', url: 'https://github.com/ada' },
    ],
    education: [
      { id: 'ed1', school: 'University of London', degree: "Bachelor's", field: 'Mathematics', startDate: '2008-09', endDate: '2012-06', gpa: '3.9' },
      { id: 'ed2', school: 'Cambridge College', degree: 'Diploma', field: 'Logic', startDate: '2006-09', endDate: '2008-06', gpa: '' },
    ],
    experience: [
      { id: 'ex1', company: 'Babbage & Co', title: 'Analytical Engineer', location: 'London', startDate: '2013-01', endDate: '', current: true, description: 'Designed algorithms for the Analytical Engine and documented them.' },
    ],
    custom: [],
    documents: [{ id: 'doc1', kind: 'resume', name: 'ada-lovelace-cv.pdf', mime: 'application/pdf', size: 40, data: pdf }],
  };
}

module.exports = { createEnv, seedProfile, ROOT };
