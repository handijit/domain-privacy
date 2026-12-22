# @handijitcom/domain-privacy

> Formerly `@handijit/domain-privacy` 0.1.2 (unpublished); see [CHANGELOG](./CHANGELOG.md).

[![npm version](https://img.shields.io/npm/v/@handijitcom/domain-privacy.svg)](https://www.npmjs.com/package/@handijitcom/domain-privacy)
[![license](https://img.shields.io/npm/l/@handijitcom/domain-privacy.svg)](./LICENSE)

KVKK consent (açık rıza) and destruction (imha) for Han Dijit programs, in plain TypeScript on
`@handijitcom/data`: notices and consent texts published as dated wordings, each person's decisions
with who answered for them, retention rules, and the real erasure of a person's records.

- **Every decision is on a wording.** A new wording asks again; the old answer stays as it was given.
- **Destruction is deletion.** Rows, journal values, search indexes, the free space of the file and
  its write-ahead log. What a law keeps (an invoice) stays and is cut loose from the person.
- **Nothing is left behind unseen.** A row that points at the person and that the engine did not name
  holds the disposal.
- **A cut run goes on** from where it stopped; a second run writes nothing.
- **The record holds no personal data**: ids, codes, days and counts.
- **No table of another package is known here.** They come through ports.
- **No legal text or period is shipped as a rule.** `KVKK_FIGURES` is dated and sourced in
  [docs/SOURCES.md](./docs/SOURCES.md).

## Requirements

- Node.js 24 or later (`node:sqlite`); in a program, the data process of Electron.
- Peers: `@handijitcom/data` 2.10 and `@handijitcom/date` 1.3.

```sh
npm install @handijitcom/domain-privacy @handijitcom/data @handijitcom/date
```

## Quick start

```ts
import { DatabaseSync } from "node:sqlite";

import { defineTable } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  createDataContext,
  createStore,
  migrateDataTables,
} from "@handijitcom/data/sqlite";
import {
  createPrivacyService,
  migratePrivacySchema,
} from "@handijitcom/domain-privacy/sqlite";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePrivacySchema(db);

// Two tables of the engine: the patient and an invoice the tax law keeps.
db.exec(`
  CREATE TABLE party_contact (${COMMON_COLUMNS_SQL}, name TEXT NOT NULL);
  CREATE TABLE sales_invoice (${COMMON_COLUMNS_SQL}, contact_id TEXT, number TEXT NOT NULL);
`);
const contact = defineTable({
  name: "party_contact",
  prefix: "party_",
  class: "main",
  columns: { name: { type: "text" } },
  description: "A patient.",
});
const invoice = defineTable({
  name: "sales_invoice",
  prefix: "sales_",
  class: "main",
  columns: {
    contact_id: { type: "id", nullable: true, references: "party_contact" },
    number: { type: "text" },
  },
  description: "An invoice.",
});

const data = createDataContext(db);
const privacy = createPrivacyService(data, {
  tables: [contact, invoice],
  subjects: [
    {
      type: "party.contact",
      table: contact,
      anonymize: () => ({ name: "Anonim" }),
      records: ({ id }) => [
        {
          table: invoice,
          ids: db
            .prepare("SELECT id FROM sales_invoice WHERE contact_id = ?")
            .all(id)
            .map((row) => String(row.id)),
          action: "detach",
          values: { contact_id: null },
          basis: "VUK 253",
        },
      ],
      holds: () => [], // open balances, legal periods
    },
  ],
});

const patient = String(
  createStore(data, contact).insert({ name: "Zeynep Karadağ" }).id
);
createStore(data, invoice).insert({ contact_id: patient, number: "A-1" });

// A consent on a wording, and its withdrawal.
const { revision } = privacy.notices.publish("Fotoğrafımın çekilmesine…", {
  code: "photo",
  kind: "consent",
});
privacy.consents.record({
  contactId: patient,
  revisionId: revision.id,
  channel: "signature",
});
privacy.consents.has(patient, "photo"); // true
privacy.consents.withdraw({
  contactId: patient,
  notice: "photo",
  channel: "verbal",
});

// What destroying the patient would do, then doing it.
privacy.disposal.plan({ subject: "party.contact", id: patient }).outcome; // "ready"
const run = await privacy.disposal.execute({
  reason: "request",
  items: [{ subject: "party.contact", id: patient }],
});
run.items[0]?.outcome; // "done"
```

`__tests__/readme.test.ts` runs this example.

## Wiring an engine

- **Migration.** Put `PRIVACY_MODULE` in the engine's chain after data.
- **When the file opens**, call `disposal.resumeAll()`: it finishes the runs that were cut short.
  Never call `resume`, `resumeAll` or `execute` inside a transaction; the file is rewritten
  (`VACUUM`), which SQLite refuses there.
- **Subjects** (`DisposalSubject`). `records` names every other row of the record, soft-deleted ones
  too, with what becomes of them:

  | `action`    | The rows                                                                                                                       |
  | ----------- | ------------------------------------------------------------------------------------------------------------------------------ |
  | `delete`    | go, with their journal values                                                                                                  |
  | `anonymize` | stay with `values` in place of the personal columns; the old values leave the journal                                          |
  | `detach`    | stay as they are (an invoice); only the bond columns in `values` change                                                        |
  | `keep`      | stay untouched                                                                                                                 |
  | `owner`     | their package destroys them (`dispose`, e.g. domain-attachment's `disposeDocument`) and the disposal checks that they are gone |

  `detach` keeps the row's other columns and its journal: a buyer's name printed on an invoice stays
  with the invoice, as the law wants. A free-text column that names the person belongs in `anonymize`.

- **Holds.** Return `{ code: "open_balance", values: { amount } }`, or
  `{ code: "legal_retention", until, values: { basis } }` with `until` from `retentionEnd`; a code of
  your own brings its `message`.
- **`tables`.** The program's declarations: references without a foreign key and polymorphic pairs
  (`owner_type`, `owner_id`) are then looked for too. Leave none out.
- **`tableNames`.** What the user calls a table's rows (`{ practice_visit: "muayene" }`): rows nobody
  claims are told so ("3 muayene"), others as "kayıt"; the hold's `tables` names them for you. It is
  said only when nothing else holds the record.
- **`searchIndex`.** `remove` and `put` of the program's own index.
- **`afterPurge`.** What lies outside the database: unused attachment files, a full copy of an
  encrypted file (`writeCopy` of engine-kit's `EngineWorld`). Awaited, and called again after a
  failure, so it must be repeatable.
- **`representation`.** Who may answer for a child or a person under guardianship.
- **Merged cards.** Call `consents.moveContact(fromId, toId)` in the merge's transaction. Destroying
  the card that stays destroys the ones merged into it.

## Concepts

- **Notice or consent.** A `notice` (aydınlatma metni) is only `acknowledged`; a `consent` (açık rıza)
  is `given`, `refused` or `withdrawn`. `lapsed` is written by a merge whose cards disagreed.
- **Valid and current.** `valid`: the latest decision stands. `current`: it is on the wording in
  force; `consents.filter(code, ids, { current: true }).denied` is who must be asked.
- **Retention rule.** One per kind of record: a date column or a named anchor, a period, from the day
  or the year's end, a method and its legal basis. `disposal.due()` lists whose period is over. A rule
  still running holds a request too, with its basis.
- **The person's consents** go with the person. Consents they gave for others stay, with the relation
  only ("anne").
- **Undo.** data's undo stack refuses a destroyed row (`UNDO_NOT_POSSIBLE`).
- **Backups.** A copy taken before the destruction still holds the person, and restoring it brings
  them back. Rotate old copies out, and destroy again after a restore: the data host's `onRestored`
  names every destroyed row, the person's addresses and visits too, so start only the people among
  them. What holds a record back holds here as well (a debt the old copy still shows): read the run.

  ```ts
  // An operation the host's `onRestored` calls with its `destroyed`.
  const people = destroyed.filter(({ table }) => table === "party_contact");
  if (people.length > 0)
    void disposal.resume(
      disposal.start({
        reason: "request",
        items: people.map(({ id, anonymized }) => ({
          subject: "party.contact",
          id,
          method: anonymized === null ? "delete" : "anonymize",
        })),
      })
    );
  ```

- **The journal's reasons.** A sentence the program gave data's journal as a write's `reason` is part
  of its chain and stays. Do not put names in it.

## API reference

### Service (`@handijitcom/domain-privacy/sqlite`)

`createPrivacyService(data, options)`:

| Member                                                                                                | What it does                                                  |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `notices.publish(text, { code?, kind?, title?, language?, effectiveOn?, note? })`                     | A new wording; the same text again writes nothing             |
| `notices.get`, `list`, `revisions`, `revision`                                                        | Reads                                                         |
| `consents.record({ contactId, revisionId, channel, decision?, at?, givenBy?, evidenceHash?, note? })` | A decision on a wording                                       |
| `consents.withdraw({ contactId, notice, channel, … })`                                                | Withdraws a consent that was given                            |
| `consents.state`, `states`, `has`, `history`, `latest`, `filter`                                      | Reads                                                         |
| `consents.moveContact(fromId, toId, reason?)`                                                         | Moves a merged card's decisions                               |
| `retention.save`, `get`, `list`, `remove(subject, version)`                                           | The rules                                                     |
| `disposal.due({ subject?, on?, limit? })`                                                             | The records whose period is over                              |
| `disposal.plan({ subject, id, method?, reason? })`                                                    | What it would do and what holds it; writes nothing            |
| `disposal.start(input)`, `resume(runId)`, `execute(input)`, `resumeAll()`                             | A run                                                         |
| `disposal.get`, `runs`, `status`                                                                      | The destruction records and where periodic destruction stands |

Options: `subjects`, `tables`, `tableNames`, `personSubject`, `representation`, `searchIndex`, `afterPurge`,
`periodicIntervalMonths` (1–6, default 3), `timeZone`, `texts`, `onEvent`
(`privacy.notice.published`, `privacy.consent.recorded`, `privacy.retention.saved`,
`privacy.retention.removed`, `privacy.disposal.finished`; inside the write's transaction).

`migratePrivacySchema`, `privacySchemaVersion`, `PRIVACY_MODULE`, `PRIVACY_TABLES`,
`PRIVACY_SCHEMA_SQL`, `PRIVACY_SCHEMA_STEPS`, `PRIVACY_SCHEMA_VERSION`: the tables.

### Pure entry (`@handijitcom/domain-privacy`)

`retentionEnd`, `retentionCutoff`, `dayInWords`, `isStanding`, `isNoticeCode`; the lists
(`NOTICE_KINDS`, `DECISIONS`, `CONSENT_STATES`, `CONSENT_CHANNELS`, `RETENTION_UNITS`, `COUNT_FROM`,
`DISPOSAL_METHODS`, `DISPOSAL_REASONS`, `DISPOSAL_OUTCOMES`, `GROUP_ACTIONS`), `KVKK_FIGURES`,
`LIMITS`, `DEFAULT_NOTICE_CODE`; `PRIVACY_TEXTS`, `mergePrivacyTexts`, `fillText`; `PrivacyError`,
`isPrivacyError`, `privacyError`, `revivePrivacyError`, `PRIVACY_REFUSAL_CODES`; `createChecker`,
`cleanText`, `fieldsOf`; every type.

### Testing (`@handijitcom/domain-privacy/testing`)

`findText(db, ...texts)` looks in every column of every table, the journal and the search indexes
included. An engine's test destroys a person who has one of everything and expects `[]`.

## Tables

| Table                      | Class     | What it holds                                           |
| -------------------------- | --------- | ------------------------------------------------------- |
| `privacy_notice`           | main      | A notice or consent text by its code                    |
| `privacy_notice_revision`  | ledger    | Its wordings, with the day in force and the text's hash |
| `privacy_consent`          | ledger    | The decisions                                           |
| `privacy_retention_rule`   | main      | The retention rules                                     |
| `privacy_destruction`      | ledger    | The destruction runs                                    |
| `privacy_destruction_item` | ledger    | Each record of a run                                    |
| `privacy_schema`           | auxiliary | The module's schema version                             |

## Errors

A `PrivacyError` has a Turkish sentence, an ORTAK §10 code and `details.reason`:

| Code           | Reasons                                                              |
| -------------- | -------------------------------------------------------------------- |
| `INVALID`      | `invalid` (`fields` lists each field)                                |
| `NOT_FOUND`    | `noticeNotFound`, `revisionNotFound`, `ruleNotFound`, `runNotFound`  |
| `WRONG_STATUS` | `kindFixed`, `notGiven`, `notConsent`                                |
| `BLOCKED`      | `cleanupBusy`: another connection reads the file; the run stays open |

A stale `version` is data's `VERSION_CONFLICT`. A record that may not be destroyed is no error: the
plan and the run say what holds it. A port that breaks its contract throws a `TypeError`.

## Contributing

```sh
npm ci
npm run verify   # lint, architecture, typecheck, tests (100 %), build, build checks, size, publint, attw, smoke
```

## Releasing

A push to `master` with a version not yet on npm publishes it with provenance, tags it and creates
the GitHub Release from this package's `CHANGELOG.md`.

## License

[MIT](./LICENSE)
