import { h, clear } from '../../ui/dom.js';
import { call } from '../../ui/api.js';
import { state, markDirty, flush, viewProfile } from '../state.js';

function download(name, text, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h('a', { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function renderSecurity(root) {
  const settings = state.data.settings;
  const msg = () => h('p', { class: 'status', role: 'status' });
  const show = (el, ok, text) => {
    el.className = `status ${ok ? 'ok' : 'bad'}`;
    el.textContent = text;
  };

  // --- auto-lock ---
  const lockOpts = [[0, 'Never (until the browser closes)'], [5, '5 minutes'], [15, '15 minutes'], [30, '30 minutes'], [60, '1 hour'], [240, '4 hours']];
  if (!lockOpts.some(([v]) => v === settings.autoLockMinutes)) {
    lockOpts.push([settings.autoLockMinutes, `${settings.autoLockMinutes} minutes`]);
    lockOpts.sort((a, b) => a[0] - b[0]);
  }
  const lock = h('select', { 'aria-label': 'Lock after', onchange: (e) => { settings.autoLockMinutes = Number(e.target.value); markDirty('settings'); } },
    lockOpts.map(([v, l]) => h('option', { value: String(v), selected: v === settings.autoLockMinutes }, l)));

  // --- change password ---
  const oldPw = h('input', { type: 'password', autocomplete: 'current-password', 'aria-label': 'Current master password' });
  const newPw = h('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'New master password' });
  const newPw2 = h('input', { type: 'password', autocomplete: 'new-password', 'aria-label': 'Repeat new master password' });
  const pwStatus = msg();
  const changePw = h('button', { class: 'btn', onclick: async () => {
    if (newPw.value.length < 8) return show(pwStatus, false, 'Use at least 8 characters.');
    if (!/\S/.test(newPw.value)) return show(pwStatus, false, 'Password cannot be only spaces.');
    if (newPw.value !== newPw2.value) return show(pwStatus, false, 'The new passwords do not match.');
    try {
      await flush();
      await call('changePassword', { oldPassword: oldPw.value, newPassword: newPw.value });
      oldPw.value = newPw.value = newPw2.value = '';
      show(pwStatus, true, 'Master password changed.');
    } catch (e) {
      show(pwStatus, false, e.message);
    }
  } }, 'Change password');

  // --- backup / restore ---
  const bkStatus = msg();
  const restorePw = h('input', { type: 'password', autocomplete: 'off', 'aria-label': 'Password of the backup', placeholder: 'Password the backup was made with' });
  const file = h('input', { type: 'file', accept: '.json,application/json', class: 'sr-only', id: 'restore-file', onchange: async (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    if (!restorePw.value) return show(bkStatus, false, 'Type the backup’s password first, then choose the file.');
    if (!confirm('Restoring replaces everything currently in Pre-Txt with the backup. Continue?')) return;
    try {
      const envelope = JSON.parse(await f.text());
      await call('importBackup', { envelope, password: restorePw.value });
      location.reload();
    } catch (err) {
      show(bkStatus, false, err instanceof SyntaxError ? 'That file is not a Pre-Txt backup.' : err.message);
    }
  } });

  // --- erase ---
  const eraseInput = h('input', { type: 'text', 'aria-label': 'Type DELETE to confirm', placeholder: 'Type DELETE', autocomplete: 'off' });
  const eraseStatus = msg();
  const eraseBtn = h('button', { class: 'btn danger', onclick: async () => {
    if (eraseInput.value !== 'DELETE') return show(eraseStatus, false, 'Type DELETE in capitals to confirm.');
    await call('erase');
    location.reload();
  } }, 'Erase everything');

  // --- recent activity ---
  const log = state.data.fillLog.slice(-8).reverse();

  clear(root).append(
    h('h1', { class: 'page-title' }, 'Security'),
    h('p', { class: 'page-lead' }, 'Your details are encrypted with a key made from your master password. Pre-Txt cannot read them without it, and cannot recover it for you.'),
    h(
      'div',
      { class: 'stack' },
      h('section', { class: 'card' }, h('h2', null, 'Auto-lock'), h('label', { class: 'field' }, h('span', null, 'Lock Pre-Txt after no activity for'), lock), h('p', { class: 'hint' }, 'Pre-Txt also locks when you close the browser. Protected fields always ask for your password again.')),
      h('section', { class: 'card' }, h('h2', null, 'Change master password'), h('div', { class: 'grid' }, h('label', { class: 'field wide' }, h('span', null, 'Current password'), oldPw), h('label', { class: 'field' }, h('span', null, 'New password (8+ characters)'), newPw), h('label', { class: 'field' }, h('span', null, 'Repeat it'), newPw2)), h('div', { class: 'actions' }, changePw), pwStatus),
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'Backup'),
        h('p', { class: 'hint' }, 'The backup file is encrypted. You need the password it had when it was made to restore it.'),
        h('div', { class: 'actions' },
          h('button', { class: 'btn', onclick: async () => {
            try {
              await flush();
              const { envelope } = await call('exportBackup');
              download(`pre-txt-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(envelope));
              show(bkStatus, true, 'Backup downloaded.');
            } catch (e) {
              show(bkStatus, false, e.message);
            }
          } }, 'Download encrypted backup'),
        ),
        h('div', { class: 'bar' }, h('label', { class: 'field grow' }, h('span', null, 'Restore from a backup'), restorePw), h('label', { class: 'btn', for: 'restore-file', tabindex: '0', onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), file.click()) }, 'Choose file…'), file),
        bkStatus,
        h('details', null, h('summary', null, 'Export this profile as plain JSON'), h('p', { class: 'hint', style: 'margin:8px 0' }, 'Not encrypted. Anyone who gets the file can read it. Documents are left out.'),
          h('button', { class: 'btn danger', onclick: () => {
            const p = structuredClone(viewProfile());
            p.documents = p.documents.map(({ data, ...meta }) => meta);
            download(`pre-txt-${p.name.replace(/[^\w-]+/g, '_')}.json`, JSON.stringify(p, null, 2));
          } }, 'Download unencrypted JSON')),
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'Recent fills'),
        log.length
          ? h('table', { class: 'table' }, h('tbody', null, log.map((l) => h('tr', null, h('td', null, l.host || 'unknown'), h('td', null, `${l.filled} filled${l.auto ? ' (auto)' : ''}`), h('td', { class: 'muted' }, new Date(l.at).toLocaleString())))))
          : h('p', { class: 'empty' }, 'Nothing filled yet.'),
      ),
      h('section', { class: 'card protected' }, h('h2', null, 'Erase everything'), h('p', { class: 'hint' }, 'Deletes your vault from this browser: details, answers, documents and settings. Backups you downloaded are not affected.'), h('div', { class: 'bar' }, h('label', { class: 'field grow' }, h('span', null, 'Type DELETE to confirm'), eraseInput), eraseBtn), eraseStatus),
    ),
  );
}
