# Changelog

## Unreleased (post-v0.1.0 improvements)

### Security & Vault
- Enforce `kdf === 'PBKDF2-SHA256'` and non-empty cryptographic fields in `isEnvelope`.
- Reject whitespace-only master passwords in vault creation and dashboard gates.
- Revoke protected-field tab grants immediately on lock, unlock, password change, backup import, erase, and tab close.
- Require `http:` / `https:` schemes in `buildChatUrl` for custom AI endpoints.
- Deduplicate custom-field and document IDs and clamp invalid document sizes in `normalizeProfile`.

### Form Classification, Planning & Parsing
- Skip phone extension/area/country-code inputs (`tel-extension`, `tel-area-code`, `tel-country-code`) and 2FA/security-question/sort-code fields.
- Expand portfolio (`dribbble`, `kaggle`, `codepen`), work-authorization (`right to work`), and non-person-name exclusions (`billing`, `shipping`, `recipient`, `holder`).
- Match verbose Yes/No option labels (`Yes, ...` / `No, ...`), Canadian provinces, additional countries, and degree tiers in `pickOption`.
- Format `<input type="number">` year fields, `MM/YY`, and `YYYY/MM` date hints cleanly.
- Fix digit-containing offline parser labels (e.g., `Address line 1:`), validate calendar dates in `parseDateLoose`, and add labels for work authorization, emergency contacts, CGPA, and portfolio links.

### AI & Answer Bank
- Broaden question similarity synonym groups and guard `findSimilar` / `pickVariant` against malformed entries.
- Strip `<think>...</think>` blocks in AI output/JSON extraction and match non-sensitive custom-field aliases in `profileFacts`.
- Deduplicate AI answers saved from the Ask AI tab via `upsertAnswer`.

### UI, Content Script & Tests
- Detect Shadow DOM forms for the floating pill, fix extensionless file acceptance checks, allow unblocking `maxLength` rows directly in the preview panel, add a Select all / Deselect all toggle, and restore focus when closing the panel.
- Improve popup double-submit prevention, keyboard shortcuts (`Enter` on Sites, `Ctrl/Cmd+Enter` on Ask AI), custom field masking, and Blob URL cleanup.
- Expand the unit suite from 179 to 193 tests, including utility and end-to-end router pipeline tests.

## v0.1.0

- Initial release: encrypted AES-256-GCM vault, field classifier, fill planner, Shadow DOM preview panel, Answer Bank, free AI drafting layer, offline/AI import, popup, dashboard, 179 unit tests, and 48 browser checks.
