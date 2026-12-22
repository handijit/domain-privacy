# Changelog

All notable changes to this package are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the package follows
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [1.2.1] - 2026-12-22

### Fixed

- Journal entries that data 2.17 has packed count as left behind too: an owner's own destruction that
  removes a row and forgets its journal values is refused however old the values are.

## [1.2.0] - 2026-12-22

### Added

- `tableNames`: what the user calls a table's rows, for the hold of rows nobody claims.

### Fixed

- The `unclaimed` hold named database tables to the user, one hold for each. It is one sentence in the
  user's words now ("3 randevu, 2 kayıt"), its `tables` are for the developer, and it is not added to a
  reason a person can act on.

## [1.1.0] - 2026-12-22

### Changed

- `@handijitcom/data` 2.10 or later: its `purgeRecord` moves an anonymised row's version and search text
  itself, so this package no longer does (the version went up by two), and its restore names what
  to destroy again.

## [1.0.0] - 2026-12-22

First release under the `@handijitcom` scope: previously `@handijit/domain-privacy` 0.1.2,
unpublished and used by no program, rebuilt for the clinic engine. The retention calendar was run
beside the archive's on 45,000 random days and periods without a difference.

### Added

- **Real destruction** (`disposal`): the engine names the rows of a person per table through a port;
  the package orders them, deletes, anonymises, detaches or hands them to their owner, and refuses
  while a row nobody named still points at them (`unclaimed`).
- **What holds a record back** is told with its reason and day: an open balance, a legal period, the
  user's own rule, or the engine's own code.
- **A run survives an interruption**: each record in its own transaction, `disposal.resume` and
  `resumeAll`; a second run of the same record writes nothing.
- **Traces**: the full-text indexes, the free space of the file and its write-ahead log are cleaned
  before a run counts as finished; then `afterPurge` is awaited.
- **`consents.moveContact`** for merged cards: a withdrawn consent never comes back; the card that
  stays is `lapsed` and asked again.
- `consents.latest` (the records list), `effectiveOn` and `language` of a notice, `countFrom:
"year_end"`, `KVKK_FIGURES` with the tax, commercial and health data periods, `PRIVACY_MODULE`,
  `PRIVACY_REFUSAL_CODES`, `./testing`'s `findText`, `docs/SOURCES.md`.

### Changed

- **Renamed** to `@handijitcom/domain-privacy` on `@handijitcom/data` 2.6 and `date` 1.3.
- The ways a consent is taken are three: `signature`, `paper`, `verbal`.
- A destruction run's reason is `retention` or `request`, never a typed sentence: the record holds
  no personal data.
- A change of a retention rule needs its `version`.

### Removed

- Users, permissions and sessions, the sensitive-field dictionary, the reveal and access log, and
  the reserved consent scopes: the codes are the engine's.
