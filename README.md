# Pre-Txt

**Type it once.** Pre-Txt is a browser extension that keeps your personal details in an encrypted vault and fills them into the forms you open, after you have looked everything over.

Give it your details in any shape: paste a resume, a bio, or a few notes. It sorts them into the right places. Open a job application, a registration form or a visa page, and Pre-Txt works out what each box is asking for, shows you the value it would enter, and fills only what you approve. It never submits a form for you.

> **Status: v0.1, first release.** The logic is covered by 179 unit tests and 48 browser checks (see [Testing](#testing)). It has **not** yet been loaded into a real Chrome as an unpacked extension by its author, so please follow [docs/MANUAL-TEST.md](docs/MANUAL-TEST.md) once before relying on it. The free-AI connections follow each provider's documented API but have not been run against the live services.

## What it does

- **A personal vault.** Identity, several emails / phones / addresses (with a default for each), links, education, work history, a summary, skills, emergency contact, your own custom fields, and documents such as your résumé. Multiple profiles (for example "Job hunt" and "Freelance").
- **Understands forms.** Reads labels, placeholders, `name`/`id`, `autocomplete` and surrounding text to decide what each field wants. Handles text boxes, dropdowns (`Mr.` / `USA` / `CA` vs `California`), radio buttons, date fields (and the format a box asks for), file uploads, repeating school or job blocks, forms inside iframes and web components, and forms built with React or Vue.
- **Preview first.** A panel lists every field with the value it would enter and a confidence tag (*Sure*, *Check*, *Unsure*). Untick, edit or switch values, then fill. Undo puts everything back.
- **Free AI for open questions.** For boxes like "Why do you want to work here?", Pre-Txt can draft an answer with a free AI (a local Ollama model, or the free tiers of Gemini, Groq or OpenRouter, or any OpenAI-compatible endpoint). Answers only use facts you saved; if a fact is missing the AI is told to say so rather than invent it.
- **Answer Bank.** Answers you write or approve are kept and suggested again when another form asks the same thing in different words. Keep a short version for boxes with character limits, see earlier versions, and mark AI drafts as approved or unreviewed.
- **Paste-anything import.** An offline reader handles contact details and labelled lines; the AI reader turns resumes and prose into structured data. You review before anything is saved.
- **Per-site control.** On each site choose *Ask* (a small button appears), *Auto* (clear matches are filled on load, with Undo) or *Never*.

## Install

Pre-Txt is a Manifest V3 extension for Chrome, Edge, Brave and other Chromium browsers. There is no build step.

1. Download or clone this repository.
2. Open `chrome://extensions` and switch on **Developer mode**.
3. Choose **Load unpacked** and select the repository folder (the one containing `manifest.json`).
4. The dashboard opens. Choose a master password and start adding details.

Shortcut: **Alt+Shift+F** fills the current page (change it at `chrome://extensions/shortcuts`). The toolbar button and the right-click menu do the same.

## Using it

1. **Add your details** in the dashboard (Profile), or paste them into **Import**.
2. Open a form and press **Alt+Shift+F**, click the toolbar button, or use the small Pre-Txt button that appears on forms.
3. Review the panel, then **Fill**. Check the page, then submit it yourself.
4. For open questions, write an answer or **Draft with AI**; save it to the Answer Bank to reuse it.

## Free AI setup

Open **AI setup** in the dashboard and switch on one or more providers. They are tried in the order shown, so a local model can go first and a free cloud model can step in when it is busy or offline.

| Provider | Notes |
| --- | --- |
| **Ollama** (local) | Private and free. Install Ollama, run `ollama pull llama3.2`, and start it with `OLLAMA_ORIGINS="chrome-extension://*"` so it accepts requests from the extension. |
| **Google Gemini** | Free key from Google AI Studio. |
| **Groq** | Free key from the Groq console. |
| **OpenRouter** | Free key; pick a model whose name ends in `:free`. |
| **Custom** | Any server that speaks the OpenAI chat-completions API (LM Studio, vLLM, ...). Chrome asks permission to contact the host the first time. |

Free tiers, limits and **model names change often**. Every model name is editable, and the **Test** button checks a provider using your saved settings. Free cloud tiers may keep or learn from what you send; use a local model if that matters to you.

## Privacy and security

- **Encrypted at rest.** Everything (details, answers, documents, API keys, site rules) is stored in one blob encrypted with AES-256-GCM. The key comes from your master password via PBKDF2-SHA256 (600,000 iterations). There is no account, no server and no way to recover a forgotten password.
- **The unlock key lives in memory only** (`chrome.storage.session`), is cleared when the browser closes, and is not readable from web pages or content scripts. Pre-Txt also locks itself after inactivity (default 1 hour, configurable).
- **Web pages never see your vault.** The code that runs inside pages only describes the form's fields and receives the values for the fields you are about to fill. Whole-vault access is limited to the extension's own pages, and the service worker enforces this.
- **Protected fields** (passport, national ID, tax ID, driver's licence, and any custom field you mark protected) are never put in a plan until you re-enter your master password for that tab, and then only for two minutes.
- **Never filled:** passwords, card numbers, security / one-time codes, usernames, search boxes, tick boxes such as "I agree", and fields that look like bot traps (hidden or off-screen honeypots).
- **Nothing is submitted for you,** and nothing is typed before you press Fill (except sites you set to *Auto*, which fills only clear matches and offers Undo; protected fields, uploads and open questions are never auto-filled).
- **What the AI sees**, and only when you ask for a draft: the question, optionally the page title and visible text, and a summary of your work and education. Never email addresses, phone numbers, addresses, dates of birth or ID numbers. Both sharing options can be switched off.
- **No telemetry.** The only network requests Pre-Txt makes are to the AI providers you turn on.
- Back up with **Security > Download encrypted backup**. The file is useless without your password.

## Limits (v0.1)

- English field labels only. `autocomplete` attributes work in any language.
- Native `<select>` lists are supported; custom dropdown widgets (React-Select, Select2, ...) are skipped and left for you. Single "I agree" style tick boxes are never touched.
- Multi-step forms are filled one step at a time (open Pre-Txt again on each step). It does not click "Add another" for you; it fills repeating blocks that are already on the page.
- No PDF import yet: copy the text out of a résumé and paste it into **Import**.
- Pages that block extension scripts (`chrome://` pages, the Chrome Web Store) cannot be filled.
- Chromium browsers only. Firefox and Safari are not supported yet.

## Project layout

```
manifest.json               Manifest V3
src/lib/                    Pure logic, shared and unit-tested
  crypto.js  vault.js       encryption and the encrypted store
  schema.js                 data model, normalising and merging data
  classifier.js             "what is this field asking for?"
  planner.js                fill plan: values, option matching, dates, repeats
  similarity.js answers.js  Answer Bank search and versions
  parser.js ai.js           offline reader, AI providers and grounded prompts
src/background/             service worker: router.js (all messages), index.js (Chrome events)
src/content/content.js      page scanner, filler, preview panel (Shadow DOM)
src/popup/  src/options/    toolbar popup and dashboard
tests/unit/                 node:test suites
tests/e2e/                  browser integration tests (Playwright)
docs/                       architecture notes and the manual test checklist
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces talk to each other.

## Testing

```bash
npm install            # only needed for the browser tests
npm test               # 179 unit tests, no browser needed
npx playwright install chromium
npm run test:e2e       # 48 checks in a real browser
```

The browser tests run the real content script, popup and dashboard in Chromium against realistic forms (a full job application with traps, a React-style controlled form, repeating blocks, an iframe, a Shadow DOM form, late-rendering forms). Their `chrome.*` calls are bridged to the real background router and vault running in Node, with a mock AI server on localhost.

**What that does not cover** is Chrome's own extension machinery: manifest parsing, service-worker start-up and shutdown, permission handling and real context menus. Recent Chrome and "Chrome for Testing" builds ignore `--load-extension`, so loading the extension automatically is awkward. That is why [docs/MANUAL-TEST.md](docs/MANUAL-TEST.md) exists. Please run it after loading the extension.

## Roadmap

- Chrome's built-in on-device AI as another free provider.
- PDF and LinkedIn-export import.
- End-to-end-encrypted sync between devices.
- Multi-step form assistance and "Add another" handling.
- Custom dropdown widgets.
- More languages for field labels.
- Firefox port.

## License

MIT. See [LICENSE](LICENSE).
