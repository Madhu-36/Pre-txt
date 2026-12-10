# Manual test checklist (about 10 minutes)

The automated tests bridge `chrome.*` into Node, so they cannot catch problems in Chrome's own extension machinery. Run this once after loading the extension, and again before publishing.

## Load it

- [ ] `chrome://extensions` > Developer mode > **Load unpacked** > the repo folder. No red "Errors" button appears on the card.
- [ ] Click **service worker** on the card: the console shows no errors.
- [ ] A new tab opens with the welcome screen ("Type it once").
- [ ] The toolbar icon shows a violet tile with a text cursor.
- [ ] `chrome://extensions/shortcuts` lists "Fill this page with Pre-Txt" (Alt+Shift+F). Assign another key if Chrome did not.

## Vault

- [ ] Create a vault. Close and reopen the dashboard: it is still unlocked. Click **Lock now**, reload: it asks for the password.
- [ ] Restart the browser: Pre-Txt is locked (the key is memory-only).
- [ ] Change the auto-lock to 5 minutes, leave the browser idle, and confirm it locks.

## Filling (use any real sign-up or job form you are happy to leave unsubmitted)

- [ ] Add a few details in the dashboard (or paste text into **Import**).
- [ ] Press the shortcut, then use the toolbar button, then right-click > **Fill this page with Pre-Txt**. Each opens the panel.
- [ ] Fill, then press **Undo**: everything returns to how it was.
- [ ] Right-click a single text box > **Fill this field with Pre-Txt**.
- [ ] Set the site to **Auto** in the popup, reload: clear matches fill on load and a toast offers Undo.
- [ ] Open a page that was already open **before** you loaded the extension and press the shortcut: it works (the worker injects the script).
- [ ] On a site with a strict Content-Security-Policy (for example github.com), the panel is styled correctly.
- [ ] A form inside an iframe (many company career pages) is filled, and the panel is visible without scrolling to the bottom of the frame.

## AI

- [ ] With Ollama: `OLLAMA_ORIGINS="chrome-extension://*" ollama serve`, enable it in **AI setup**, press **Test**.
- [ ] With a free Gemini / Groq / OpenRouter key: press **Test**. If it fails, check the model name against the provider's current list; names change.
- [ ] Ollama on a non-default port still works (confirms `http://localhost/*` matches any port).
- [ ] A custom endpoint on another host triggers Chrome's permission prompt once.

## Backup

- [ ] Download an encrypted backup, erase everything, restore it with the right password.
