# Architecture

Pre-Txt is a Manifest V3 extension with no build step. Plain ES modules everywhere except the content script, which must be a single classic script.

```
 web page (+ iframes)                 service worker                      extension pages
┌──────────────────────┐   messages  ┌────────────────────────┐  messages  ┌──────────────────┐
│ content.js           │ ──────────▶ │ router.js              │ ◀───────── │ popup / dashboard │
│  scan fields         │             │  ext-only vs any-sender│            └──────────────────┘
│  preview panel       │ ◀────────── │  grants, sanitising    │
│  type the values     │   plan      │ vault.js (encrypted)   │
└──────────────────────┘             │ planner / classifier   │ ── fetch ──▶ AI providers
                                     └────────────────────────┘
        chrome.storage.local  = encrypted vault blob
        chrome.storage.session = unlock key + last-activity time (memory only)
```

## One fill, step by step

1. The user triggers a fill (shortcut, toolbar, pill, context menu). The service worker messages every frame of the tab (injecting the content script first if the page predates the extension).
2. Each frame's content script **describes** its fields: kind, input type, label, placeholder, `name`/`id`, `autocomplete`, nearby text, section heading, `maxlength`, and the options of dropdowns and radio groups. Honeypots, hidden fields, password fields and tick boxes are dropped here.
3. It sends the descriptors to the service worker (`plan`). The worker's router sanitises them (size limits, known kinds only), then `planner.buildPlan` runs:
   - `classifier.classify` maps each field to a canonical key (`firstName`, `address.city`, `edu.school`, ...) with a confidence from where the evidence came (autocomplete > label > placeholder > name/id > nearby text).
   - `resolveCandidates` finds saved values (default email first, the Nth school for the Nth school block, ...).
   - Dropdowns and radios go through `pickOption` (aliases for countries, US states, months, yes/no, titles); dates are formatted for the box (`type=date`, `MM/DD/YYYY` hints, ...).
   - Protected fields come back **locked** with no value.
   - Open questions are matched against the Answer Bank by meaning.
4. The content script shows the plan in a Shadow DOM panel. The user edits, unticks, optionally unlocks protected fields (a password check that grants one tab access for two minutes), drafts answers with AI, then fills.
5. Values are typed with the native value setter plus `input`/`change` events, so React/Vue/Angular controlled inputs register them. Every change is recorded so Undo can restore it.

## Security boundaries

- Only `router.js` touches decrypted data. Handlers marked `ext: true` (whole-vault read/write, backup, erase, AI chat and import, password change) refuse any sender that is not an extension page.
- Content scripts can only: read status, unlock, verify the password, request a plan for descriptors they send, fetch the document for an upload they were told about, save an answer, draft an answer, log a fill and read/write the rule for their own site.
- The protected-field grant is held in the worker's memory, keyed by tab, expires after two minutes, and is revoked on lock, unlock, password change, backup restore, erase, or tab close.
- AI requests are built in `ai.js` from an explicit allow-list of profile facts (`profileFacts`). Contact details, addresses, dates of birth and ID numbers are not on it.

## Data model

One JSON document, encrypted as a unit (`schema.js`):

```
{ schema, activeProfileId,
  profiles: [{ id, name, fields{}, emails[], phones[], addresses[], links[], education[], experience[], custom[], documents[] }],
  answers:  [{ id, question, answer, shortAnswer, tags, source, status, host, history[] }],
  settings: { autoLockMinutes, showPill, defaultSiteRule, siteRules{}, ai{ order, enabled, keys, models, endpoints, ... } },
  fillLog:  [...] }
```

`normalizeVaultData` runs on every load and save, so malformed or hostile data (a bad backup, an AI reply) can never produce an invalid vault.

## Testing seams

`createVault` takes storage adapters and a clock; `createRouter` takes a `chromeApi` object; `ai.complete` takes a `fetchImpl`. That is what lets 193 unit tests and the browser suite run without a real extension host.
