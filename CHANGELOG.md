# Changelog

## 0.5.1

- Clear empty level schedules after settlement and reserve empty levels that still have an active batch. Recover stale D1 progress when deleted answers identify a reused level.
- Defer D3 exemption until the active batch settles, including restored batches with the last key word removed.
- Enforce the 20,000-word cap per account at write and reload time. Keep the desktop SQLite document limit at 64 MiB.
- Apply the same 64 MiB UTF-8 limit to JSON export and import. Write compact JSON for both manual and automatic backups.
- Track backup dates and rotate snapshots per account. Keep legacy date-only snapshots untouched.

## 0.5.0

- Browser version now stores data in IndexedDB (no longer limited by the 5 MB localStorage quota), queues writes, migrates existing localStorage data once and notifies other tabs through BroadcastChannel; falls back to localStorage when IndexedDB is unavailable.
- Desktop SQLite recovery copies are throttled to at most one per 5 minutes (still keeping the newest 3, and always archiving before reset) so answering no longer writes two full database copies every time; the database document format is unchanged.
- Lookup now prefers the bundled offline dictionary (the ~11k-entry wordbook catalog) for Chinese meaning, part of speech and phonetic, and only calls online dictionary sources for words the catalog does not cover (or that still lack core fields); an audio URL is synthesized when a meaning is known, with TTS fallback during playback.
- Added a virtual "高频核心词" wordbook (top 2000 words by ECDICT frequency merged from the six exam books) as the default picker option.
- Added word-list export: CSV (UTF-8 BOM, Excel-friendly, including target meaning, level, key flag, lapses and next review) and Anki TSV (word, meaning, phonetic, example, part of speech); the desktop save dialog now selects file filters by extension.
- Added a free quiz mode (随机自测) built from the current filtered word list: D1 self-grade, D2 spelling or mixed, wrong-answer rotation, and a summary with missed words; quiz state lives only in memory and never touches words, schedule or statistics.
- Added dark mode, manually toggled in Settings and persisted locally, with dark overrides for notice, history, heatmap and review-card colors.
- Added a local daily study reminder with configurable time: when due words or pending tasks exist and the app is open, the desktop client shows a native reminder dialog (new `show_reminder` command) and the browser shows an in-page toast, at most once per day.
- Tests: new P2 unit and headless-browser suites cover word export, offline lookup, the core wordbook, quiz mode with database equality checks, dark mode persistence and the local reminder; Rust tests cover throttled recovery snapshots.

## 0.4.5

- Added a weak-words (错题本) filter with error counts, a "错词专项" review entry on the home page, and weak-word sorting by error count; weak review uses the existing review mode and stays compatible with v3/v4/v5 backups.
- Added word detail view with answer history, first-attempt accuracy, mastery fields and next review status; the feedback screen now shows the next review date.
- Added sorting options (level/created, error count, due date, alphabetical) to the word list.
- Added undo for word deletion (restores the exact previous state when no other change occurred since deletion).
- Added local password change with current-password verification.
- Added daily automatic backup on the desktop client: pick a folder, export once per day on first launch, keep the newest 7 backups, with manual "backup now" and disable options.
- Added a 5-week study heatmap and 7-day due forecast to the statistics page.
- Added keyboard shortcuts in study (Space/Enter reveal, 1/2 self-grade, Enter next, Esc close modal) and auto-focus for spelling inputs.
- The bundled 1.6 MB wordbook catalog is now loaded on demand when opening the wordbook picker instead of at startup.

## 0.4.4

- Fixed manual update check in the desktop client: added the missing `checkUpdate` / `downloadUpdate` bridge commands, aligned the update config key with the Rust reader, and completed the signed-manifest download verification build (sha2 dependency, hex digest).
- Unified the release version across package.json, Cargo.toml, tauri.conf.json, app.js and package-lock.json, enforced by `scripts/check-version.cjs` in `npm run check` and the desktop prepare step.
- Fixed the desktop smoke test to receive the app version from Rust and verify the real update-check round trip.
- Batched level grouping, target-level selection and schedule sync during word imports; importing all six bundled wordbooks (11,306 words) now takes about one second instead of minutes, with identical level assignment.
- D3 dictation now waits for asynchronously loaded speech voices, prefers English voices, ignores canceled utterances, and offers a Chinese-meaning fallback hint when pronunciation is unavailable.

## 0.4.3

- Restored the original border collie badge, curious/happy/sleeping illustrations, favicon and touch icons from the user-supplied source archive.
- Restored the original Windows ICO and generated remaining platform PNG sizes from the original 512px application icon.
- Restored distinct illustrations for waiting, empty, answer feedback and completed practice states.

## 0.4.2

- Bundled six ECDICT exam-tag vocabulary books with Chinese definitions, parts of speech and available phonetics.
- Added offline previews and 20/100/500-word imports that skip existing vocabulary and preserve study progress.
- Included the upstream MIT license, pinned source revision, generation script and provenance checksums.
- Added batch, overlap, persistence and real desktop wordbook import checks.

## 0.4.1

- Fixed disabled registration/login buttons after switching forms or a failed submission.
- Added real button-click checks for form switching, validation errors and registration retries.
- Added a release command that builds, runs the desktop smoke test, copies both executables and verifies SHA-256 hashes.
- Displayed the desktop version on the login screen to distinguish installed copies.

## 0.4.0

- Added a Windows desktop application using Rust and Tauri 2.
- Added SQLite transactions with revision checks and retained recovery snapshots.
- Moved desktop dictionary requests to Rust with fixed upstream URLs and bounded concurrency.
- Added native backup saving and confirmation dialogs, plus single-instance startup.
- Preserved v3/v4/v5 JSON import and the shared learning engine.
- Added desktop persistence, failure rollback, serialization and migration regression tests.

## 0.3.0

- Added a recovery screen for unreadable local data.
- Added a download option for the original corrupted storage payload before reset.
- Added revision checks to prevent silent overwrites between browser tabs.
- Added storage usage information in the local settings page.
- Added word search across phonetics and part of speech.
- Added word status and level filters with 100-word pages.
- Added batch-import preview and invalid-row feedback.
- Added npm scripts and GitHub Actions validation.
