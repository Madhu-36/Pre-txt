// Pre-Txt content script. Runs in every page and frame, but stays invisible
// until there is a form to help with. It never submits anything and never sees
// the vault: it describes the fields it finds, asks the service worker for a
// plan, shows that plan for review, and only then types.
(() => {
  'use strict';
  if (window.__pretxtLoaded) return;
  window.__pretxtLoaded = true;

  const HOST = location.hostname.toLowerCase().replace(/^www\./, '');
  const IS_TOP = window.top === window;
  const REDUCED_MOTION = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---------- messaging ----------

  function send(msg) {
    return new Promise((resolve) => {
      try {
        chrome.runtime.sendMessage(msg, (res) => {
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(res || { ok: false, error: 'No response from Pre-Txt.' });
        });
      } catch {
        resolve({ ok: false, error: 'Pre-Txt was updated. Reload this page to use it.' });
      }
    });
  }

  // ---------- scanning the page ----------

  const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const textOf = (n) => clip(n && n.textContent, 300);
  const TEXT_TYPES = new Set(['text', 'email', 'tel', 'url', 'number', 'date', 'month']);
  const HONEYPOT = /honey|\btrap\b|bot[-_ ]?field|leave[-_ ]?blank|do[-_ ]?not[-_ ]?fill|hpot|nofill/i;

  let registry = new Map(); // fieldId -> { kind, el } | { kind: 'radio', els: [] }

  function deepQueryAll(root, selector) {
    const out = [];
    const walk = (r) => {
      out.push(...r.querySelectorAll(selector));
      for (const host of r.querySelectorAll('*')) if (host.shadowRoot) walk(host.shadowRoot);
    };
    walk(root);
    return out;
  }

  function isVisible(node) {
    if (!node.isConnected) return false;
    const cs = getComputedStyle(node);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse') return false;
    if (parseFloat(cs.opacity) === 0) return false;
    const r = node.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    if (r.right + window.scrollX < 0 || r.bottom + window.scrollY < 0) return false; // parked off-screen
    let a = node.parentElement;
    for (let i = 0; a && i < 10; i++, a = a.parentElement) {
      const s = getComputedStyle(a);
      if (s.display === 'none' || parseFloat(s.opacity) === 0) return false;
      if ((s.overflow === 'hidden' || s.overflow === 'clip') && (a.clientWidth < 2 || a.clientHeight < 2)) return false;
    }
    return true;
  }

  function isHoneypot(node) {
    if (HONEYPOT.test(`${node.name || ''} ${node.id || ''} ${node.className && node.className.baseVal === undefined ? node.className : ''}`)) return true;
    if (node.closest && node.closest('[aria-hidden="true"]') && node.type !== 'file') return true;
    return false;
  }

  function optionLabel(radio) {
    const l = labelFor(radio);
    if (l) return l;
    const next = radio.nextSibling;
    return clip(next && next.textContent, 80) || radio.value || '';
  }

  function labelText(labelEl) {
    const c = labelEl.cloneNode(true);
    c.querySelectorAll('input,select,textarea,button,option,script,style').forEach((n) => n.remove());
    return textOf(c);
  }

  // Closest text that probably labels this control (previous siblings, up to three levels out).
  function proximity(node) {
    let cur = node;
    for (let depth = 0; depth < 3 && cur && cur.parentElement; depth++) {
      let sib = cur.previousElementSibling;
      for (let hops = 0; sib && hops < 3; hops++, sib = sib.previousElementSibling) {
        if (/^(INPUT|SELECT|TEXTAREA|BUTTON|SCRIPT|STYLE)$/.test(sib.tagName) || sib.querySelector('input,select,textarea')) continue;
        const t = textOf(sib);
        if (t && t.length <= 120) return { text: t, depth };
      }
      cur = cur.parentElement;
      if (depth >= 1 && cur.querySelectorAll('input:not([type=hidden]),select,textarea').length > 1) break;
    }
    return null;
  }

  function labelFor(node) {
    const root = node.getRootNode();
    const bits = [];
    const lb = node.getAttribute('aria-labelledby');
    if (lb) {
      for (const id of lb.split(/\s+/)) {
        const t = (root.getElementById && root.getElementById(id)) || document.getElementById(id);
        if (t) bits.push(textOf(t));
      }
    }
    if (!bits.length && node.labels && node.labels.length) for (const l of node.labels) bits.push(labelText(l));
    if (!bits.length) {
      const w = node.closest('label');
      if (w) bits.push(labelText(w));
    }
    return clip(bits.join(' '), 200);
  }

  function sectionOf(node) {
    const fs = node.closest('fieldset');
    if (fs) {
      const lg = fs.querySelector(':scope > legend');
      if (lg) return clip(textOf(lg), 120);
    }
    let a = node;
    for (let i = 0; a && i < 8; i++, a = a.parentElement) {
      let sib = a.previousElementSibling;
      for (let hops = 0; sib && hops < 4; hops++, sib = sib.previousElementSibling) {
        if (/^(H[1-6]|LEGEND)$/.test(sib.tagName) || sib.getAttribute('role') === 'heading') return clip(textOf(sib), 120);
      }
    }
    return '';
  }

  function groupLabel(radios) {
    const first = radios[0];
    const fs = first.closest('fieldset');
    if (fs && radios.every((r) => fs.contains(r))) {
      const lg = fs.querySelector(':scope > legend');
      if (lg) return clip(textOf(lg), 200);
    }
    const rg = first.closest('[role=radiogroup],[role=group]');
    if (rg) {
      const al = rg.getAttribute('aria-label');
      if (al) return clip(al, 200);
      const by = rg.getAttribute('aria-labelledby');
      const t = by && document.getElementById(by.split(/\s+/)[0]);
      if (t) return textOf(t);
    }
    let anc = first.parentElement;
    while (anc && !radios.every((r) => anc.contains(r))) anc = anc.parentElement;
    for (let i = 0; anc && i < 3; i++, anc = anc.parentElement) {
      const sib = anc.previousElementSibling;
      if (sib && !sib.querySelector('input,select,textarea')) {
        const t = textOf(sib);
        if (t && t.length <= 160) return t;
      }
    }
    return '';
  }

  function baseDescriptor(node, id, kind) {
    const lab = labelFor(node);
    const prox = proximity(node);
    return {
      id,
      kind,
      type: kind === 'text' ? (node.type || 'text').toLowerCase() : kind,
      name: clip(node.name, 100),
      idAttr: clip(node.id, 100),
      placeholder: clip(node.placeholder || node.getAttribute('aria-placeholder'), 120),
      autocomplete: clip(node.getAttribute('autocomplete'), 100),
      ariaLabel: clip(node.getAttribute('aria-label'), 200),
      label: lab || (prox && prox.depth <= 1 ? prox.text : ''),
      nearby: lab ? (prox ? prox.text : '') : prox && prox.depth > 1 ? prox.text : '',
      section: sectionOf(node),
      maxLength: node.maxLength > 0 ? node.maxLength : 0,
      options: [],
    };
  }

  // Finds every fillable control and returns the descriptors sent to the planner.
  function collectFields() {
    registry = new Map();
    const out = [];
    const radioGroups = new Map();
    let n = 0;
    const nextId = () => `f${++n}`;

    for (const node of deepQueryAll(document, 'input, select, textarea')) {
      if (node.disabled || node.readOnly || isHoneypot(node)) continue;
      const tag = node.tagName.toLowerCase();

      if (tag === 'textarea') {
        if (!isVisible(node)) continue;
        const id = nextId();
        registry.set(id, { kind: 'textarea', el: node });
        out.push(baseDescriptor(node, id, 'textarea'));
      } else if (tag === 'select') {
        if (!isVisible(node)) continue;
        const id = nextId();
        const d = baseDescriptor(node, id, 'select');
        d.options = Array.from(node.options).slice(0, 600).map((o) => ({ value: o.value, text: clip(o.text, 120), disabled: o.disabled }));
        registry.set(id, { kind: 'select', el: node });
        out.push(d);
      } else {
        const type = (node.type || 'text').toLowerCase();
        if (type === 'file') {
          const id = nextId();
          registry.set(id, { kind: 'file', el: node });
          out.push(baseDescriptor(node, id, 'file'));
        } else if (type === 'radio') {
          if (!node.name) continue;
          const vis = isVisible(node) || (node.labels && node.labels[0] && isVisible(node.labels[0]));
          if (!vis) continue;
          const key = node.name;
          const scope = node.form || node.getRootNode();
          if (!radioGroups.has(scope)) radioGroups.set(scope, new Map());
          const g = radioGroups.get(scope);
          if (!g.has(key)) g.set(key, []);
          g.get(key).push(node);
        } else if (TEXT_TYPES.has(type)) {
          if (!isVisible(node)) continue;
          if (node.getAttribute('role') === 'combobox' || /^(list|both)$/.test(node.getAttribute('aria-autocomplete') || '')) continue;
          const id = nextId();
          registry.set(id, { kind: 'text', el: node });
          out.push(baseDescriptor(node, id, 'text'));
        }
      }
    }

    for (const g of radioGroups.values()) {
      for (const radios of g.values()) {
        const id = nextId();
        const d = baseDescriptor(radios[0], id, 'radio');
        d.label = groupLabel(radios) || d.ariaLabel || '';
        d.nearby = '';
        d.name = clip(radios[0].name, 100);
        d.options = radios.map((r) => ({ value: r.value, text: optionLabel(r) }));
        registry.set(id, { kind: 'radio', els: radios });
        out.push(d);
      }
    }
    return out;
  }

  function hasFillableFields() {
    const nodes = deepQueryAll(
      document,
      'input:not([type=hidden]):not([type=submit]):not([type=button]):not([type=checkbox]):not([type=password]):not([type=search]):not([type=image]), textarea, select',
    );
    let visible = 0;
    for (let i = 0; i < nodes.length && i < 60; i++) {
      if (nodes[i].disabled || nodes[i].readOnly || isHoneypot(nodes[i])) continue;
      if (isVisible(nodes[i]) || nodes[i].type === 'radio') visible++;
      if (visible >= 2) return true;
    }
    return false;
  }

  const currentValue = (ent) => {
    if (ent.kind === 'radio') return ent.els.some((r) => r.checked) ? 'checked' : '';
    if (ent.kind === 'select') return '';
    if (ent.kind === 'file') return ent.el.files && ent.el.files.length ? 'file' : '';
    return (ent.el.value || '').trim() ? ent.el.value : '';
  };

  // ---------- filling ----------

  let lastFill = []; // for Undo

  function setNativeValue(node, value) {
    const proto =
      node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : node instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    const desc = Object.getOwnPropertyDescriptor(proto, 'value');
    if (desc && desc.set) desc.set.call(node, value);
    else node.value = value;
  }

  function fire(node, value) {
    let ev;
    try {
      ev = new InputEvent('input', { bubbles: true, composed: true, inputType: 'insertText', data: value });
    } catch {
      ev = new Event('input', { bubbles: true, composed: true });
    }
    node.dispatchEvent(ev);
    node.dispatchEvent(new Event('change', { bubbles: true }));
  }

  function typeInto(node, value) {
    try {
      node.focus({ preventScroll: true });
    } catch {
      /* some elements cannot take focus */
    }
    setNativeValue(node, value);
    fire(node, value);
    try {
      node.blur();
    } catch {
      /* ignore */
    }
  }

  const loose = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

  function flash(node) {
    const t = node.offsetParent === null && node.labels && node.labels[0] ? node.labels[0] : node;
    const prev = [t.style.outline, t.style.outlineOffset];
    t.style.outline = '2px solid #5B3FC4';
    t.style.outlineOffset = '2px';
    setTimeout(() => {
      t.style.outline = prev[0];
      t.style.outlineOffset = prev[1];
    }, 2200);
  }

  function acceptsFile(accept, name, mime) {
    if (!accept) return true;
    const base = String(name || '');
    const dot = base.lastIndexOf('.');
    const ext = dot >= 0 ? base.slice(dot).toLowerCase() : '';
    return accept
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean)
      .some((a) => (a.startsWith('.') ? !!ext && a === ext : a.endsWith('/*') ? String(mime).toLowerCase().startsWith(a.slice(0, -1)) : a === String(mime).toLowerCase()));
  }

  async function applyFile(row, ent) {
    const res = await send({ type: 'doc', id: row.docId });
    if (!res.ok) return { ok: false, reason: res.error };
    if (!acceptsFile(ent.el.accept, res.name, res.mime)) return { ok: false, reason: `This upload only accepts ${ent.el.accept}` };
    const bin = atob(res.data);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], res.name, { type: res.mime }));
    lastFill.push({ kind: 'file', el: ent.el });
    ent.el.files = dt.files;
    ent.el.dispatchEvent(new Event('input', { bubbles: true }));
    ent.el.dispatchEvent(new Event('change', { bubbles: true }));
    flash(ent.el);
    return { ok: ent.el.files.length === 1, verified: true };
  }

  async function applyRow(row) {
    const ent = registry.get(row.fieldId);
    if (!ent) return { ok: false, reason: 'That field is no longer on the page.' };
    try {
      if (row.kind === 'file') return await applyFile(row, ent);

      if (row.kind === 'radio') {
        const radio = ent.els[row.optionIndex];
        if (!radio) return { ok: false, reason: 'Choice not found.' };
        lastFill.push({ kind: 'radio', els: ent.els, prev: ent.els.findIndex((r) => r.checked) });
        radio.click();
        flash(radio);
        return { ok: radio.checked, verified: radio.checked };
      }

      if (row.kind === 'select') {
        const sel = ent.el;
        lastFill.push({ kind: 'select', el: sel, prev: sel.selectedIndex });
        sel.focus({ preventScroll: true });
        sel.selectedIndex = row.optionIndex;
        sel.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        flash(sel);
        return { ok: true, verified: sel.selectedIndex === row.optionIndex };
      }

      const node = ent.el;
      lastFill.push({ kind: 'text', el: node, prev: node.value });
      typeInto(node, row.value);
      flash(node);
      return { ok: true, verified: node.value === row.value || loose(node.value) === loose(row.value) };
    } catch (e) {
      return { ok: false, reason: String((e && e.message) || e) };
    }
  }

  function undoLastFill() {
    for (const e of lastFill.reverse()) {
      try {
        if (e.kind === 'text') typeInto(e.el, e.prev);
        else if (e.kind === 'file') {
          e.el.value = ''; // clears the attached file
          e.el.dispatchEvent(new Event('input', { bubbles: true }));
          e.el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (e.kind === 'select') {
          e.el.selectedIndex = e.prev;
          e.el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
          e.el.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (e.kind === 'radio') {
          if (e.prev >= 0) e.els[e.prev].click();
          else {
            e.els.forEach((r) => (r.checked = false));
            e.els[0].dispatchEvent(new Event('change', { bubbles: true }));
          }
        }
      } catch {
        /* best effort */
      }
    }
    const n = lastFill.length;
    lastFill = [];
    return n;
  }

  // ---------- planning ----------

  const pageContext = () => {
    const main = document.querySelector('main, article, [role=main]') || document.body;
    return { title: clip(document.title, 200), host: HOST, context: clip(main ? main.innerText : '', 1500) };
  };

  // Asks the service worker for a plan and applies page-side details (already-filled fields).
  async function planPage({ includeSensitive = false, descriptors } = {}) {
    const ds = descriptors || collectFields();
    if (!ds.length) return { ok: true, empty: true };
    const res = await send({ type: 'plan', descriptors: ds, includeSensitive });
    if (!res.ok) return res;
    const { plan } = res;
    const byId = new Map(ds.map((d) => [d.id, d]));
    const rows = [];
    for (const r of plan.rows) {
      r.maxLength = (byId.get(r.fieldId) && byId.get(r.fieldId).maxLength) || 0;
      const ent = registry.get(r.fieldId);
      const existing = ent ? currentValue(ent) : '';
      if (existing && r.kind !== 'select' && !r.locked) {
        if (r.kind === 'text' || r.kind === 'textarea') {
          if (existing === r.value) continue; // nothing to change
        }
        r.checked = false;
        r.note = 'Already filled in';
        r.prefilled = true;
      }
      rows.push(r);
    }
    const questions = plan.questions
      .map((q) => {
        const ent = registry.get(q.fieldId);
        const existing = ent && ent.kind !== 'radio' ? currentValue(ent) : '';
        const s = q.suggestion;
        const text = existing || (s ? s.text : '');
        return {
          ...q,
          text,
          source: s && !existing ? s.source : 'manual',
          edited: false,
          saved: !existing && !!s && s.status === 'approved',
          prefilled: !!existing,
          checked: !existing && !!s && s.status === 'approved' && s.score >= 0.75 && s.fits,
          note: existing ? 'Already has text' : '',
          busy: false,
        };
      })
      .filter((q) => registry.has(q.fieldId));
    return { ok: true, rows, questions, missing: plan.missing, unknown: plan.unknown, profile: res.profile, aiReady: res.aiReady, descriptors: ds };
  }

  // ---------- UI (Shadow DOM so page CSS cannot touch it) ----------

  const CSS = `
:host { all: initial; }
*, *::before, *::after { box-sizing: border-box; }
.root {
  --paper:#F6F5FA; --card:#FFFFFF; --ink:#1C1A2E; --muted:#5E5A78; --line:#DCD8EC;
  --ditto:#5B3FC4; --ditto-ink:#FFFFFF; --ditto-soft:#E9E4FA; --ok:#1B7A4F; --warn:#9A5B00; --bad:#B3261E;
  font: 14px/1.45 "Segoe UI Variable Text","SF Pro Text",system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;
  color: var(--ink);
}
@media (prefers-color-scheme: dark) {
  .root { --paper:#14121F; --card:#1D1A2D; --ink:#EDEBFA; --muted:#A9A4C6; --line:#34304D;
    --ditto:#A592FF; --ditto-ink:#14121F; --ditto-soft:#2A2450; --ok:#5AD19A; --warn:#F0B14E; --bad:#FF8A80; }
}
button { font: inherit; color: inherit; cursor: pointer; }
:focus-visible { outline: 2px solid var(--ditto); outline-offset: 2px; }
.mono { font-family: ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace; }

.pill { position: fixed; right: 16px; bottom: var(--bottom, 16px); display: flex; align-items: stretch; background: var(--ditto); color: var(--ditto-ink);
  border-radius: 999px; box-shadow: 0 6px 20px rgba(28,26,46,.28); overflow: hidden; }
.pill button { border: 0; background: transparent; color: inherit; padding: 9px 14px; font-weight: 600; letter-spacing: .01em; }
.pill .go::after { content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 4px; vertical-align: -2px; background: currentColor; }
.pill .x { padding: 9px 12px 9px 8px; opacity: .75; border-left: 1px solid rgba(255,255,255,.28); }
.pill .x:hover, .pill .go:hover { background: rgba(255,255,255,.14); }

.panel { position: fixed; right: 16px; bottom: var(--bottom, 16px); width: min(392px, calc(100vw - 24px)); max-height: min(660px, var(--maxh, calc(100vh - 24px)));
  display: flex; flex-direction: column; background: var(--paper); border: 1px solid var(--line); border-radius: 14px;
  box-shadow: 0 14px 44px rgba(28,26,46,.3); overflow: hidden; }
.panel:focus { outline: none; }
.hd { display: flex; align-items: center; gap: 8px; padding: 10px 12px; background: var(--card); border-bottom: 1px solid var(--line); }
.brand { font-weight: 700; letter-spacing: .01em; }
.brand::after { content: ""; display: inline-block; width: 2px; height: 1em; margin-left: 3px; vertical-align: -2px; background: var(--ditto); }
.who { color: var(--muted); font-size: 12px; flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.icon { border: 0; background: transparent; width: 28px; height: 28px; border-radius: 8px; font-size: 18px; line-height: 1; color: var(--muted); }
.icon:hover { background: var(--ditto-soft); color: var(--ink); }
.body { overflow: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 10px; }
.lead { margin: 0; color: var(--muted); }
.lead b { color: var(--ink); }
.h { margin: 6px 0 -2px; font-size: 12px; font-weight: 700; color: var(--muted); letter-spacing: .02em; }

.row { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 8px 10px; display: grid; grid-template-columns: auto 1fr; gap: 2px 10px; }
.row.off { opacity: .72; }
.row > input[type=checkbox] { grid-row: 1 / span 3; margin: 3px 0 0; width: 16px; height: 16px; accent-color: var(--ditto); }
.top { display: flex; align-items: center; gap: 8px; min-width: 0; }
.name { font-weight: 600; background: none; border: 0; padding: 0; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.name:hover { text-decoration: underline; }
.plabel { color: var(--muted); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.tag { margin-left: auto; flex: none; font-size: 11px; font-weight: 600; padding: 1px 7px; border-radius: 999px; border: 1px solid currentColor; white-space: nowrap; }
.tag.high { color: var(--ok); } .tag.medium { color: var(--warn); } .tag.low { color: var(--bad); }
.val { width: 100%; font: 13px ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace; color: var(--ink); background: var(--paper);
  border: 1px solid var(--line); border-radius: 7px; padding: 5px 7px; }
select.val { font-family: inherit; }
.static { font: 13px ui-monospace,"SF Mono","Cascadia Mono",Menlo,Consolas,monospace; overflow-wrap: anywhere; }
.note { font-size: 12px; color: var(--muted); }
.note.warn { color: var(--warn); } .note.bad { color: var(--bad); } .note.ok { color: var(--ok); }

.q { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 9px 10px; display: flex; flex-direction: column; gap: 6px; }
.q .qt { display: flex; gap: 8px; align-items: flex-start; font-weight: 600; }
.q .qt input { margin-top: 3px; width: 16px; height: 16px; accent-color: var(--ditto); flex: none; }
.q textarea { width: 100%; min-height: 84px; resize: vertical; font: 13px/1.45 inherit; font-family: inherit; color: var(--ink);
  background: var(--paper); border: 1px solid var(--line); border-radius: 7px; padding: 7px 8px; }
.acts { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.count { margin-left: auto; font-size: 12px; color: var(--muted); }
.count.over { color: var(--bad); font-weight: 600; }

.btn { border: 1px solid var(--line); background: var(--card); border-radius: 8px; padding: 6px 11px; font-weight: 600; }
.btn:hover { border-color: var(--ditto); }
.btn.pri { background: var(--ditto); color: var(--ditto-ink); border-color: var(--ditto); }
.btn.pri:hover { filter: brightness(1.08); }
.btn[disabled] { opacity: .55; cursor: default; }
.ft { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px; background: var(--card); border-top: 1px solid var(--line); }
.ft .line { display: flex; gap: 8px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
.chk { display: flex; gap: 6px; align-items: center; font-size: 12px; color: var(--muted); }
.chk input { accent-color: var(--ditto); }
.pw { display: flex; gap: 6px; }
.pw input { flex: 1; font: inherit; color: var(--ink); background: var(--paper); border: 1px solid var(--line); border-radius: 8px; padding: 7px 9px; }
.msg { margin: 0; }
.err { color: var(--bad); }
.list { margin: 0; padding-left: 18px; color: var(--muted); font-size: 12px; }

.toast { position: fixed; right: 16px; bottom: var(--bottom, 16px); max-width: min(360px, calc(100vw - 24px)); display: flex; gap: 10px; align-items: center;
  background: var(--card); color: var(--ink); border: 1px solid var(--line); border-left: 4px solid var(--ditto); border-radius: 10px; padding: 10px 12px;
  box-shadow: 0 10px 30px rgba(28,26,46,.28); }
.toast.bad { border-left-color: var(--bad); }
`;

  const ui = { host: null, shadow: null, root: null, pill: null, panel: null, toast: null, toastTimer: 0 };

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
      else if (k === 'checked' || k === 'disabled' || k === 'selected') e[k] = !!v;
      else if (k === 'value') e.value = v;
      else e.setAttribute(k, v === true ? '' : String(v));
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return e;
  }

  // Like parent.append(...), but skips null/false (a bare append(null) would print the word "null").
  function put(parent, ...kids) {
    for (const kid of kids.flat(Infinity)) {
      if (kid == null || kid === false) continue;
      parent.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return parent;
  }

  function ensureHost() {
    if (ui.host && ui.host.isConnected) return;
    ui.pill = ui.panel = ui.toast = null;
    ui.host = document.createElement('div');
    ui.host.setAttribute('data-pretxt', '');
    ui.host.style.cssText = 'all:initial;position:fixed;right:0;bottom:0;width:0;height:0;z-index:2147483647;';
    ui.shadow = ui.host.attachShadow({ mode: 'open' });
    ui.root = h('div', { class: 'root' });
    // A constructable stylesheet is not blocked by a page's Content-Security-Policy,
    // unlike an inline <style> element, so it is used whenever the browser supports it.
    try {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(CSS);
      ui.shadow.adoptedStyleSheets = [sheet];
    } catch {
      const style = document.createElement('style');
      style.textContent = CSS;
      ui.shadow.append(style);
    }
    ui.shadow.append(ui.root);
    document.documentElement.appendChild(ui.host);
    if (!IS_TOP) trackVisibleArea();
  }

  // A tall iframe can extend far below the browser window, and a fixed panel would sit at the
  // bottom of the whole frame. Follow the part of the frame that is actually on screen instead.
  let frameObserver = null;
  function trackVisibleArea() {
    if (frameObserver || typeof IntersectionObserver === 'undefined') return;
    frameObserver = new IntersectionObserver(
      (entries) => {
        const r = entries[entries.length - 1].intersectionRect;
        if (!r || r.height < 40 || !ui.root) return;
        const bottom = Math.max(12, window.innerHeight - (r.y + r.height) + 12);
        ui.root.style.setProperty('--bottom', `${Math.round(bottom)}px`);
        ui.root.style.setProperty('--maxh', `${Math.max(220, Math.round(r.height - 24))}px`);
      },
      { threshold: [0, 0.05, 0.25, 0.5, 0.75, 1] },
    );
    frameObserver.observe(document.documentElement);
  }

  function removeEl(key) {
    if (ui[key]) ui[key].remove();
    ui[key] = null;
  }

  // --- toast ---

  function toast(message, { bad = false, action = null } = {}) {
    ensureHost();
    removeEl('toast');
    clearTimeout(ui.toastTimer);
    ui.toast = h(
      'div',
      { class: `toast${bad ? ' bad' : ''}`, role: 'status' },
      h('span', null, message),
      action && h('button', { class: 'btn', onclick: () => { action.run(); removeEl('toast'); } }, action.label),
    );
    ui.root.append(ui.toast);
    ui.toastTimer = setTimeout(() => removeEl('toast'), action ? 9000 : 4500);
  }

  // --- pill ---

  let pillWanted = false;

  function showPill() {
    if (S.view !== 'closed') return;
    ensureHost();
    if (ui.pill) return;
    ui.pill = h(
      'div',
      { class: 'pill' },
      h('button', { class: 'go', onclick: () => openPanel(), 'aria-label': 'Fill this form with Pre-Txt' }, 'Pre-Txt'),
      h('button', { class: 'x', title: 'Hide on this site', 'aria-label': 'Hide Pre-Txt on this site', onclick: hideOnThisSite }, '×'),
    );
    ui.root.append(ui.pill);
  }

  async function hideOnThisSite() {
    removeEl('pill');
    pillWanted = false;
    const r = await send({ type: 'setSiteRule', host: HOST, rule: 'never' });
    toast(r.ok ? 'Hidden on this site. You can change that in the Pre-Txt dashboard.' : r.error, { bad: !r.ok });
  }

  // --- the panel ---

  const S = {
    view: 'closed', // closed | loading | setup | locked | ready | result | error | empty
    message: '',
    rows: [],
    questions: [],
    missing: [],
    unknown: [],
    profile: null,
    aiReady: false,
    overwrite: false,
    saveAnswers: true,
    unlocking: null, // null | 'vault' | 'sensitive'
    pwError: '',
    busy: false,
    results: null,
  };

  let lastFocusEl = null;

  function closePanel() {
    S.view = 'closed';
    S.unlocking = null;
    removeEl('panel');
    if (pillWanted) showPill();
    if (lastFocusEl && lastFocusEl.isConnected && typeof lastFocusEl.focus === 'function') {
      try {
        lastFocusEl.focus({ preventScroll: true });
      } catch {
        /* element cannot receive focus */
      }
    }
    lastFocusEl = null;
  }

  async function openPanel() {
    if (S.view === 'closed') lastFocusEl = document.activeElement;
    ensureHost();
    removeEl('pill');
    removeEl('toast');
    S.view = 'loading';
    S.message = '';
    render();

    const st = await send({ type: 'status' });
    if (!st.ok) return fail(st.error);
    if (!st.exists) return IS_TOP ? setView('setup') : closeQuiet();
    if (!st.unlocked) {
      if (!IS_TOP) return closeQuiet();
      S.unlocking = 'vault';
      S.pwError = '';
      return setView('locked');
    }
    await loadPlan({});
  }

  function closeQuiet() {
    S.view = 'closed';
    removeEl('panel');
    if (pillWanted) showPill();
  }

  function setView(v) {
    S.view = v;
    render();
  }

  function fail(msg) {
    S.message = msg || 'Something went wrong.';
    setView('error');
  }

  async function loadPlan({ includeSensitive = false } = {}) {
    S.busy = true;
    const prevRows = new Map(S.rows.map((r) => [r.fieldId, r]));
    const res = await planPage({ includeSensitive });
    S.busy = false;
    if (!res.ok) {
      if (res.code === 'locked') {
        S.unlocking = 'vault';
        return IS_TOP ? setView('locked') : closeQuiet();
      }
      return fail(res.error);
    }
    if (res.empty) {
      // frames without a form stay silent so that only the frame holding the form shows a panel
      if (IS_TOP && !document.querySelector('iframe')) {
        S.message = 'No fillable fields found on this page.';
        return setView('empty');
      }
      return closeQuiet();
    }
    S.profile = res.profile;
    S.aiReady = res.aiReady;
    S.rows = res.rows.map((r) => {
      const p = prevRows.get(r.fieldId);
      return p && !p.locked && !r.locked ? { ...r, checked: p.checked, value: p.value } : r;
    });
    S.questions = res.questions;
    S.missing = res.missing;
    S.unknown = res.unknown;
    S.results = null;
    S.unlocking = null;
    setView('ready');
  }

  const selectedCount = () => S.rows.filter((r) => r.checked && !r.locked).length + S.questions.filter((q) => q.checked && q.text.trim()).length;

  function scrollToField(fieldId) {
    const ent = registry.get(fieldId);
    const node = ent && (ent.el || ent.els[0]);
    if (!node) return;
    const t = node.offsetParent === null && node.labels && node.labels[0] ? node.labels[0] : node;
    t.scrollIntoView({ block: 'center', behavior: REDUCED_MOTION ? 'auto' : 'smooth' });
    flash(node);
  }

  function confidenceTag(level) {
    const text = level === 'high' ? 'Sure' : level === 'medium' ? 'Check' : 'Unsure';
    return h('span', { class: `tag ${level}`, title: `Match confidence: ${level}` }, text);
  }

  function rowView(r) {
    const off = !r.checked || r.locked;
    const warnEl = h('div', { class: 'note warn' }, r.blocked || r.warn || '');
    const cb = h('input', {
      type: 'checkbox',
      checked: r.checked && !r.locked,
      disabled: r.locked || !!r.blocked,
      'aria-label': `Fill ${r.label}`,
      'data-k': `cb-${r.fieldId}`,
      onchange: (e) => {
        r.checked = e.target.checked;
        r.noteDirty = true;
        render();
      },
    });
    let rowEl;
    let control;
    if (r.locked) control = h('div', { class: 'note' }, 'Protected. Unlock below to include it.');
    else if (r.kind === 'text' || r.kind === 'textarea') {
      if (r.alternatives.length > 1) {
        control = h(
          'select',
          { class: 'val', 'aria-label': `${r.label} value`, onchange: (e) => (r.value = e.target.value) },
          r.alternatives.map((a) => h('option', { value: a.value, selected: a.value === r.value }, a.display)),
        );
      } else {
        control = h('input', {
          class: 'val',
          value: r.value,
          'aria-label': `${r.label} value`,
          oninput: (e) => {
            r.value = e.target.value;
            if (r.maxLength > 0) {
              const wasBlocked = !!r.blocked;
              const over = r.value.length > r.maxLength;
              r.blocked = over ? `Too long for this field (max ${r.maxLength})` : '';
              if (over) r.checked = false;
              else if (wasBlocked && r.value.trim()) r.checked = true;
              cb.checked = r.checked && !r.locked;
              cb.disabled = r.locked || !!r.blocked;
              warnEl.textContent = r.blocked || r.warn || '';
              if (rowEl) rowEl.className = `row${!r.checked || r.locked ? ' off' : ''}`;
              updateFillButton();
            }
          },
        });
      }
    } else if (r.alternatives.length > 1) {
      control = h(
        'select',
        {
          class: 'val',
          'aria-label': `${r.label} value`,
          onchange: (e) => {
            const a = r.alternatives[Number(e.target.value)];
            r.value = a.value;
            r.optionIndex = a.optionIndex;
            r.docId = a.docId;
            r.display = a.display;
          },
        },
        r.alternatives.map((a, i) => h('option', { value: String(i), selected: a.optionIndex === r.optionIndex && a.docId === r.docId }, a.display)),
      );
    } else control = h('div', { class: 'static' }, r.display);

    rowEl = h(
      'div',
      { class: `row${off ? ' off' : ''}` },
      cb,
      h('div', { class: 'top' }, h('button', { class: 'name', title: 'Show this field on the page', onclick: () => scrollToField(r.fieldId) }, r.label), r.pageLabel && r.pageLabel.toLowerCase() !== r.label.toLowerCase() ? h('span', { class: 'plabel', title: 'The label on the page' }, r.pageLabel) : null, r.locked ? null : confidenceTag(r.level)),
      control,
      warnEl,
      r.note ? h('div', { class: 'note' }, r.note) : null,
    );
    return rowEl;
  }

  async function draftWithAI(q) {
    if (q.busy) return;
    if (!S.aiReady) {
      await send({ type: 'openOptions', hash: 'ai' });
      return;
    }
    q.busy = true;
    q.note = 'Drafting…';
    render();
    const res = await send({ type: 'aiAnswer', question: q.question, maxLength: q.maxLength, page: pageContext() });
    q.busy = false;
    const r = res.ok ? res.result : { ok: false, error: res.error };
    if (r.ok) {
      q.text = r.answer;
      q.source = 'ai';
      q.edited = false;
      q.saved = false;
      q.checked = true;
      q.note = `Drafted by ${r.providerLabel || r.provider}${r.trimmed ? ' and shortened to fit' : ''}. Read it before you fill.`;
      q.noteClass = 'ok';
    } else if (r.needsInfo) {
      q.note = `Not enough saved info to answer honestly: ${r.needsInfo}`;
      q.noteClass = 'warn';
    } else {
      q.note = r.error || 'The AI request failed.';
      q.noteClass = 'bad';
    }
    render();
  }

  async function saveQuestion(q, quiet = false) {
    if (!q.text.trim()) return;
    const res = await send({
      type: 'answerSave',
      question: q.question,
      answer: q.text,
      source: q.source,
      status: q.source === 'ai' && !q.edited ? 'draft' : 'approved',
      host: HOST,
    });
    if (res.ok) {
      q.saved = true;
      if (!quiet) {
        q.note = q.source === 'ai' && !q.edited ? 'Saved to the Answer Bank as a draft.' : 'Saved to the Answer Bank.';
        q.noteClass = 'ok';
        render();
      }
    } else if (!quiet) {
      q.note = res.error;
      q.noteClass = 'bad';
      render();
    }
  }

  function questionView(q) {
    const s = q.suggestion;
    const info = q.note
      ? h('div', { class: `note ${q.noteClass || ''}` }, q.note)
      : s && !q.prefilled
        ? h('div', { class: 'note' }, `From your Answer Bank (${s.status === 'approved' ? 'approved' : 'unreviewed draft'}, ${Math.round(s.score * 100)}% match${s.variant === 'short' ? ', short version' : ''}${s.fits ? '' : ', too long for this box'}).`)
        : h('div', { class: 'note' }, 'No saved answer yet.');
    const over = q.maxLength > 0 && q.text.length > q.maxLength;
    const cb = h('input', { type: 'checkbox', checked: q.checked, 'data-k': `qcb-${q.fieldId}`, 'aria-label': 'Fill this answer', onchange: (e) => { q.checked = e.target.checked; updateFillButton(); } });
    const counter = h('span', { class: `count${over ? ' over' : ''}` }, q.maxLength ? `${q.text.length} / ${q.maxLength}` : `${q.text.length} characters`);
    return h(
      'div',
      { class: 'q' },
      h(
        'label',
        { class: 'qt' },
        cb,
        h('span', null, q.question),
      ),
      h('textarea', {
        'aria-label': `Answer to: ${q.question}`,
        'data-k': `qta-${q.fieldId}`,
        value: q.text,
        placeholder: 'Write an answer, or draft one with AI',
        oninput: (e) => {
          q.text = e.target.value;
          q.edited = true;
          q.saved = false;
          if (!q.checked && q.text.trim()) {
            q.checked = true;
            cb.checked = true;
          } else if (!q.text.trim()) {
            q.checked = false;
            cb.checked = false;
          }
          updateFillButton();
          const over2 = q.maxLength > 0 && q.text.length > q.maxLength;
          counter.className = `count${over2 ? ' over' : ''}`;
          counter.textContent = q.maxLength ? `${q.text.length} / ${q.maxLength}` : `${q.text.length} characters`;
        },
      }),
      info,
      h(
        'div',
        { class: 'acts' },
        h('button', { class: 'btn', disabled: q.busy, onclick: () => draftWithAI(q) }, S.aiReady ? (q.busy ? 'Drafting…' : 'Draft with AI') : 'Set up free AI'),
        h('button', { class: 'btn', disabled: !q.text.trim() || q.saved, onclick: () => saveQuestion(q) }, q.saved ? 'Saved' : 'Save answer'),
        h('button', { class: 'btn', title: 'Show this box on the page', onclick: () => scrollToField(q.fieldId) }, 'Show'),
        counter,
      ),
    );
  }

  async function submitUnlock(input) {
    const password = input.value;
    if (!password) return;
    S.busy = true;
    S.pwError = '';
    render();
    if (S.unlocking === 'vault') {
      const r = await send({ type: 'unlock', password });
      S.busy = false;
      if (!r.ok) {
        S.pwError = r.error;
        return render();
      }
      closePanel();
      send({ type: 'reopen' }); // every frame re-checks, so the frame holding the form shows its panel
    } else {
      const v = await send({ type: 'verify', password });
      S.busy = false;
      if (!v.ok || !v.verified) {
        S.pwError = 'That is not your master password.';
        return render();
      }
      await loadPlan({ includeSensitive: true });
    }
  }

  async function doFill() {
    S.busy = true;
    render();
    lastFill = [];
    const done = [];
    const failed = [];
    let unverified = 0;
    for (const r of S.rows.filter((x) => x.checked && !x.locked)) {
      const res = await applyRow(r);
      if (res.ok) {
        done.push(r.label);
        if (res.verified === false) unverified++;
      } else failed.push(`${r.label}: ${res.reason || 'could not be filled'}`);
    }
    for (const q of S.questions.filter((x) => x.checked && x.text.trim())) {
      const ent = registry.get(q.fieldId);
      if (!ent) continue;
      try {
        lastFill.push({ kind: 'text', el: ent.el, prev: ent.el.value });
        typeInto(ent.el, q.text);
        flash(ent.el);
        done.push(q.question);
        if (S.saveAnswers && !q.saved) await saveQuestion(q, true);
      } catch (e) {
        failed.push(`${q.question}: ${(e && e.message) || 'could not be filled'}`);
      }
    }
    send({ type: 'log', host: HOST, filled: done.length, total: S.rows.length + S.questions.length, auto: false });
    S.busy = false;
    S.results = { done: done.length, failed, unverified };
    setView('result');
  }

  function updateFillButton() {
    if (!ui.fillBtn || !ui.fillBtn.isConnected) return;
    const n = selectedCount();
    ui.fillBtn.disabled = n === 0 || S.busy;
    ui.fillBtn.textContent = S.busy ? 'Filling…' : `Fill ${n} selected`;
  }

  function render() {
    if (S.view === 'closed') return;
    ensureHost();
    const old = ui.panel;
    const active = ui.shadow.activeElement;
    const activeKey = active && active.getAttribute ? active.getAttribute('data-k') : null;
    const scroll = old && old.querySelector('.body') ? old.querySelector('.body').scrollTop : 0;
    const panel = h('div', {
      class: 'panel',
      role: 'dialog',
      'aria-label': 'Pre-Txt',
      'aria-busy': S.busy || S.view === 'loading' ? 'true' : null,
      tabindex: '-1',
    });
    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        closePanel();
      }
    });

    const header = h(
      'div',
      { class: 'hd' },
      h('span', { class: 'brand' }, 'Pre-Txt'),
      h('span', { class: 'who' }, S.profile && S.view === 'ready' ? `Profile: ${S.profile.name}` : ''),
      h('button', { class: 'icon', 'aria-label': 'Close', onclick: closePanel }, '×'),
    );

    const body = h('div', { class: 'body' });
    const footer = h('div', { class: 'ft' });

    if (S.view === 'loading') body.append(h('p', { class: 'lead', role: 'status' }, 'Reading this page…'));

    if (S.view === 'error' || S.view === 'empty') {
      body.append(h('p', { class: S.view === 'error' ? 'msg err' : 'lead', role: 'alert' }, S.message));
      footer.append(h('div', { class: 'line' }, h('button', { class: 'btn', onclick: closePanel }, 'Close')));
    }

    if (S.view === 'setup') {
      body.append(h('p', { class: 'lead' }, h('b', null, 'Set up your vault first. '), 'Pre-Txt keeps your details encrypted on this computer, protected by a master password.'));
      footer.append(
        h('div', { class: 'line' }, h('button', { class: 'btn', onclick: closePanel }, 'Not now'), h('button', { class: 'btn pri', onclick: () => { send({ type: 'openOptions' }); closePanel(); } }, 'Create my vault')),
      );
    }

    if (S.view === 'locked') {
      const pw = h('input', { type: 'password', 'aria-label': 'Master password', autocomplete: 'current-password', placeholder: 'Master password' });
      pw.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') submitUnlock(pw);
      });
      const form = h(
        'div',
        { class: 'pw' },
        pw,
        h('button', { class: 'btn pri', disabled: S.busy, onclick: () => submitUnlock(pw) }, S.busy ? 'Checking…' : 'Unlock'),
      );
      put(body, h('p', { class: 'lead' }, h('b', null, 'Pre-Txt is locked. '), 'Enter your master password to fill this page.'), form, S.pwError ? h('p', { class: 'msg err', role: 'alert' }, S.pwError) : null);
      footer.append(h('div', { class: 'line' }, h('button', { class: 'btn', onclick: closePanel }, 'Cancel')));
      setTimeout(() => pw.focus(), 0);
    }

    if (S.view === 'ready') {
      const n = selectedCount();
      const total = S.rows.length;
      body.append(
        h(
          'p',
          { class: 'lead', role: 'status' },
          total || S.questions.length
            ? [h('b', null, `${total} ${total === 1 ? 'field' : 'fields'}`), ` matched${S.questions.length ? `, ${S.questions.length} open ${S.questions.length === 1 ? 'question' : 'questions'}` : ''}. Untick anything you do not want filled.`]
            : 'Nothing on this page matches your saved details yet.',
        ),
      );
      if (S.rows.length) body.append(...S.rows.map(rowView));
      if (S.questions.length) body.append(h('div', { class: 'h' }, 'Open questions'), ...S.questions.map(questionView));
      if (S.missing.length) {
        body.append(
          h('div', { class: 'h' }, 'Nothing saved for'),
          h('ul', { class: 'list' }, S.missing.slice(0, 8).map((m) => h('li', null, `${m.label}${m.reason ? ` (${m.reason})` : ''}`))),
          h('button', { class: 'btn', onclick: () => send({ type: 'openOptions' }) }, 'Add details in the dashboard'),
        );
      }
      if (S.unknown.length) body.append(h('p', { class: 'note' }, `${S.unknown.length} other ${S.unknown.length === 1 ? 'field was' : 'fields were'} not recognised and will be left alone.`));

      const hasLocked = S.rows.some((r) => r.locked);
      const unlockBlock = S.unlocking === 'sensitive';
      if (S.rows.some((r) => r.prefilled) || S.questions.some((q) => q.prefilled)) {
        footer.append(
          h(
            'label',
            { class: 'chk' },
            h('input', {
              type: 'checkbox',
              checked: S.overwrite,
              onchange: (e) => {
                S.overwrite = e.target.checked;
                for (const r of S.rows) if (r.prefilled) r.checked = S.overwrite;
                for (const q of S.questions) if (q.prefilled && q.text.trim()) q.checked = S.overwrite;
                render();
              },
            }),
            'Replace values already on the page',
          ),
        );
      }
      if (S.questions.length) {
        footer.append(
          h('label', { class: 'chk' }, h('input', { type: 'checkbox', checked: S.saveAnswers, onchange: (e) => (S.saveAnswers = e.target.checked) }), 'Save filled answers to the Answer Bank'),
        );
      }
      if (hasLocked && !unlockBlock) {
        footer.append(h('button', { class: 'btn', onclick: () => { S.unlocking = 'sensitive'; S.pwError = ''; render(); } }, 'Unlock protected fields'));
      }
      if (unlockBlock) {
        const pw = h('input', { type: 'password', 'aria-label': 'Master password', autocomplete: 'current-password', placeholder: 'Master password' });
        pw.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') submitUnlock(pw);
        });
        put(footer, h('div', { class: 'pw' }, pw, h('button', { class: 'btn pri', disabled: S.busy, onclick: () => submitUnlock(pw) }, 'Unlock')), S.pwError ? h('p', { class: 'msg err', role: 'alert' }, S.pwError) : null);
        setTimeout(() => pw.focus(), 0);
      }
      const toggleable = S.rows.filter((r) => !r.locked && !r.blocked);
      const anyChecked = toggleable.some((r) => r.checked);
      footer.append(
        h(
          'div',
          { class: 'line' },
          h(
            'div',
            { class: 'acts' },
            h('button', { class: 'btn', onclick: closePanel }, 'Close'),
            toggleable.length >= 2
              ? h('button', {
                  class: 'btn',
                  'data-k': 'toggle-all',
                  onclick: () => {
                    const next = !anyChecked;
                    for (const r of toggleable) r.checked = next;
                    render();
                  },
                }, anyChecked ? 'Deselect all' : 'Select all')
              : null,
          ),
          (ui.fillBtn = h('button', { class: 'btn pri', disabled: n === 0 || S.busy, onclick: doFill }, S.busy ? 'Filling…' : `Fill ${n} selected`)),
        ),
      );
    }

    if (S.view === 'result') {
      const r = S.results;
      body.append(
        h('p', { class: 'lead', role: 'status' }, h('b', null, `Filled ${r.done} ${r.done === 1 ? 'field' : 'fields'}. `), 'Look it over, then submit the form yourself. Pre-Txt never submits for you.'),
      );
      if (r.unverified) body.append(h('p', { class: 'note warn' }, `${r.unverified} ${r.unverified === 1 ? 'field was' : 'fields were'} reformatted by the page. Check ${r.unverified === 1 ? 'it' : 'them'}.`));
      if (r.failed.length) body.append(h('div', { class: 'h' }, 'Could not fill'), h('ul', { class: 'list' }, r.failed.map((f) => h('li', null, f))));
      footer.append(
        h(
          'div',
          { class: 'line' },
          h('button', { class: 'btn', onclick: () => { const n = undoLastFill(); toast(n ? 'Put the previous values back.' : 'Nothing to undo.'); closePanel(); } }, 'Undo'),
          h('button', { class: 'btn pri', onclick: closePanel }, 'Done'),
        ),
      );
    }

    panel.append(header, body);
    if (footer.childNodes.length) panel.append(footer);
    if (old) old.replaceWith(panel);
    else ui.root.append(panel);
    ui.panel = panel;
    body.scrollTop = scroll;
    if (!old) setTimeout(() => panel.focus({ preventScroll: true }), 0);
    else if (activeKey) {
      const again = ui.shadow.querySelector(`[data-k="${activeKey}"]`);
      if (again) again.focus({ preventScroll: true });
    }
  }

  // ---------- auto mode, pill refresh, context-menu fill ----------

  let autoDone = false;

  async function runAuto() {
    autoDone = true;
    const res = await planPage({});
    if (!res.ok || res.empty) return;
    const picks = res.rows.filter((r) => r.level === 'high' && !r.locked && !r.warn && !r.blocked && !r.prefilled && r.kind !== 'file');
    if (!picks.length) return;
    lastFill = [];
    let n = 0;
    for (const r of picks) if ((await applyRow(r)).ok) n++;
    if (!n) return;
    send({ type: 'log', host: HOST, filled: n, total: res.rows.length, auto: true });
    toast(`Pre-Txt filled ${n} ${n === 1 ? 'field' : 'fields'}. Check them before you submit.`, { action: { label: 'Undo', run: () => undoLastFill() } });
  }

  let refreshTimer = 0;
  let lastRefresh = 0;

  async function refreshPill() {
    refreshTimer = 0;
    lastRefresh = Date.now();
    if (S.view !== 'closed' || document.hidden) return;
    if (!hasFillableFields()) {
      pillWanted = false;
      removeEl('pill');
      return;
    }
    if (innerWidth < 260 || innerHeight < 120) return;
    const st = await send({ type: 'siteRule', host: HOST });
    if (!st.ok || st.locked || st.rule === 'never') {
      pillWanted = false;
      removeEl('pill');
      return;
    }
    if (st.rule === 'auto' && !autoDone) runAuto();
    if (st.showPill) {
      pillWanted = true;
      showPill();
    }
  }

  function scheduleRefresh() {
    if (refreshTimer) return;
    const wait = Math.max(1200, 4000 - (Date.now() - lastRefresh));
    refreshTimer = setTimeout(refreshPill, wait);
  }

  let lastContextEl = null;
  document.addEventListener(
    'contextmenu',
    (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      lastContextEl = path[0] || e.target;
    },
    true,
  );

  async function fillContextField() {
    const node = lastContextEl;
    const ds = collectFields();
    let id = null;
    for (const [fid, ent] of registry) if (ent.el === node || (ent.els && ent.els.includes(node))) id = fid;
    if (!id) return toast('Right-click a text box, list or choice first.', { bad: true });
    const st = await send({ type: 'status' });
    if (!st.ok || !st.unlocked) return openPanel();
    const res = await planPage({ descriptors: ds.filter((d) => d.id === id) });
    if (!res.ok) return toast(res.error, { bad: true });
    if (res.questions && res.questions.length) return toast('That is an open question. Use the Pre-Txt panel to draft or reuse an answer.');
    const row = res.rows && res.rows[0];
    if (row && row.locked) return toast('That field is protected. Open the Pre-Txt panel to unlock it.');
    if (!row) return toast('Nothing saved matches this field.');
    lastFill = [];
    const r = await applyRow({ ...row, checked: true });
    toast(r.ok ? `Filled ${row.label}.` : r.reason || 'Could not fill that field.', { bad: !r.ok, action: r.ok ? { label: 'Undo', run: () => undoLastFill() } : null });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== 'string') return false;
    if (msg.type === 'pretxt:open') {
      sendResponse({ ok: true });
      openPanel();
    } else if (msg.type === 'pretxt:fill-field') {
      sendResponse({ ok: true });
      fillContextField();
    }
    return false;
  });

  // ---------- start ----------

  try {
    new MutationObserver(scheduleRefresh).observe(document.documentElement, { childList: true, subtree: true });
  } catch {
    /* no observer, no live refresh */
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) scheduleRefresh();
  });
  window.addEventListener('focus', scheduleRefresh);
  scheduleRefresh();
})();
