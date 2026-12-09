# Changelog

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
