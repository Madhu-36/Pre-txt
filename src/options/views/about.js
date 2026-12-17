import { h, clear } from '../../ui/dom.js';

export function renderAbout(root) {
  const m = chrome.runtime.getManifest();
  clear(root).append(
    h('h1', { class: 'page-title' }, 'About Pre-Txt'),
    h('p', { class: 'page-lead' }, `Version ${m.version}. Type your details once, and let forms fill themselves in, after you have checked them.`),
    h(
      'div',
      { class: 'stack' },
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'How filling works'),
        h('p', null, 'Open a page with a form and press Alt+Shift+F, click the toolbar button, or use the small Pre-Txt button on the page. You see every field and its value first. Untick what you do not want, edit anything, then fill. Pre-Txt never submits a form for you.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn', onclick: () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) }, 'Change the keyboard shortcut')),
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'What Pre-Txt never fills'),
        h('p', null, 'Passwords, card numbers, security codes, one-time codes, usernames, search boxes, and tick boxes such as "I agree to the terms". Protected fields such as passport or tax numbers need your master password every time.'),
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'Encryption'),
        h('p', null, 'Your vault is encrypted locally with AES-256-GCM using a key derived from your master password via PBKDF2-SHA256 (600,000 iterations). The unlock key is kept in session memory only and cleared when your browser closes.'),
      ),
      h(
        'section',
        { class: 'card' },
        h('h2', null, 'Open source'),
        h('p', null, h('a', { href: 'https://github.com/Madhu-36/Pre-txt', target: '_blank', rel: 'noopener noreferrer' }, 'github.com/Madhu-36/Pre-txt')),
      ),
    ),
  );
}
