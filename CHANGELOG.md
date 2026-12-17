# Changelog

## Unreleased (post-v0.1.0 improvements)

### Security & Vault
- Enforce `kdf === 'PBKDF2-SHA256'` and non-empty cryptographic fields in `isEnvelope`, and accept URL-safe/whitespace-wrapped base64 in `b64ToBytes`.
- Reject whitespace-only master passwords in vault creation and dashboard gates, and reject non-string/empty passwords before PBKDF2 in `unlock` and `changePassword`.
- Revoke protected-field tab grants immediately on lock, unlock, password change, backup import, erase, and tab close.
- Require `http:` / `https:` schemes without embedded credentials in `buildChatUrl` for custom AI endpoints.
- Deduplicate custom-field and document IDs, normalize custom aliases and answer tags, and clamp invalid document sizes and timestamps in `schema.js`.
- Validate profile IDs in `setActiveProfile` and whitelist dashboard tabs in `openOptions`.

### Form Classification, Planning & Parsing
- Skip phone extension/area/country-code inputs (`tel-extension`, `tel-area-code`, `tel-country-code`), `honorific-suffix`, and 2FA/security-question/sort-code fields.
- Expand portfolio (`dribbble`, `kaggle`, `codepen`), work-authorization (`right to work`), work city/location, start/end date variants, and non-person-name exclusions (`billing`, `shipping`, `recipient`, `holder`).
- Match verbose Yes/No option labels (`Yes, ...` / `No, ...`), word-boundary alias matches, Canadian provinces, additional countries, degree tiers, and skip disabled `<select>` options in `pickOption`.
- Format `<input type="number">` year fields, `MM/YY`, and `YYYY/MM` date hints cleanly, and extract partial year/month parts from `dateOfBirth`.
- Fix CamelCase `GitHub:`/`LinkedIn:` and digit-containing offline parser labels (e.g., `Address line 1:`), normalize `@handle` / `in/handle` links, ignore numeric URL slugs when scanning phone numbers, and validate calendar dates in `parseDateLoose`.

### AI & Answer Bank
- Broaden question similarity synonym groups (including diversity/inclusion and availability) and guard `findSimilar` / `pickVariant` against malformed entries.
- Strip `<think>...</think>` blocks and `Answer:`/`Draft:` prefixes in AI output, surface Gemini safety block reasons, and match non-sensitive custom-field aliases in `profileFacts`.
- Deduplicate AI answers saved from the Ask AI tab and avoid duplicate consecutive history entries in `upsertAnswer`.

### UI, Content Script & Tests
- Detect Shadow DOM forms for the floating pill, forward disabled option flags and `aria-placeholder`, fix extensionless file acceptance checks, allow unblocking `maxLength` rows directly in the preview panel, add a Select all / Deselect all toggle, set `aria-busy`, and restore focus when closing the panel.
- Improve popup error handling and active profile visibility, AI setup inline validation, Import `Clear` action and target profile label, About encryption summary, keyboard shortcuts (`Enter` on Sites, `Ctrl/Cmd+Enter` on Ask AI), custom field masking, and Blob URL cleanup.
- Expand the unit suite to 199 tests, including utility and end-to-end router pipeline tests.

## v0.1.0

- Initial release: encrypted AES-256-GCM vault, field classifier, fill planner, Shadow DOM preview panel, Answer Bank, free AI drafting layer, offline/AI import, popup, dashboard, 179 unit tests, and 48 browser checks.
