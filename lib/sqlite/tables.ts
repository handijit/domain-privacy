import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "privacy_";

// The module's tables as `@handijitcom/data`'s table registry knows them (ORTAK §2).
// `PRIVACY_SCHEMA_SQL` makes the same tables. Consents and destruction records are ledgers: their
// rows are only added, so no undo takes one back; what a run learns later are its bond columns.

const notice = defineTable({
  name: "privacy_notice",
  prefix: PREFIX,
  class: "main",
  columns: {
    code: { type: "text", businessKey: true },
    kind: { type: "text" },
    title: { type: "text" },
    language: { type: "text" },
  },
  description:
    "A privacy notice or an explicit consent text by its code (id fixed by the code); its wordings are its revisions.",
});

const revision = defineTable({
  name: "privacy_notice_revision",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    notice_id: { type: "id", references: "privacy_notice" },
    revision: { type: "integer" },
    text: { type: "text" },
    text_hash: { type: "hash" },
    effective_on: { type: "date" },
    note: { type: "text", nullable: true },
  },
  description:
    "One published wording of a notice, numbered, with its first day in force and the SHA-256 of its text; never changed.",
});

const consent = defineTable({
  name: "privacy_consent",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    contact_id: { type: "id" },
    notice_id: { type: "id", references: "privacy_notice" },
    revision_id: { type: "id", references: "privacy_notice_revision" },
    decision: { type: "text" },
    channel: { type: "text", nullable: true },
    decided_at: { type: "instant" },
    given_by_contact_id: { type: "id", nullable: true },
    given_by_name: { type: "text", nullable: true },
    given_by_relation: { type: "text", nullable: true },
    evidence_hash: { type: "hash", nullable: true },
    note: { type: "text", nullable: true },
  },
  description:
    "A person informed of a notice, or giving, refusing or withdrawing a consent, against the wording they saw: how, when, who answered for them and the proof.",
});

const rule = defineTable({
  name: "privacy_retention_rule",
  prefix: PREFIX,
  class: "main",
  columns: {
    subject_type: { type: "text", businessKey: true },
    anchor: { type: "text" },
    period: { type: "integer" },
    unit: { type: "text" },
    count_from: { type: "text" },
    method: { type: "text" },
    legal_basis: { type: "text" },
    note: { type: "text", nullable: true },
    active: { type: "boolean" },
  },
  description:
    "How long a kind of record is kept, from which date, its legal basis and how it is destroyed after (id fixed by the kind).",
});

const destruction = defineTable({
  name: "privacy_destruction",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    reason: { type: "text" },
    cleaned_at: { type: "instant", nullable: true, link: true },
    finished_at: { type: "instant", nullable: true, link: true },
  },
  description:
    "A destruction run (imha tutanağı): why it ran, when its traces last left the disk and when it finished.",
});

const destructionItem = defineTable({
  name: "privacy_destruction_item",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    destruction_id: { type: "id", references: "privacy_destruction" },
    subject_type: { type: "text" },
    subject_id: { type: "id" },
    rule_id: {
      type: "id",
      nullable: true,
      references: "privacy_retention_rule",
    },
    method: { type: "text" },
    outcome: { type: "text", nullable: true, link: true },
    details: { type: "json", nullable: true, link: true },
    settled_at: { type: "instant", nullable: true, link: true },
  },
  description:
    "One record of a run, without personal data: its kind and id, the method, the outcome (none while it waits), the codes of what held it and the row counts per table.",
});

/** Every table of the module, a referenced table before its referrers. */
const PRIVACY_TABLES = Object.freeze({
  notice,
  revision,
  consent,
  rule,
  destruction,
  destructionItem,
  schema: schemaTable(PREFIX),
});

export { PRIVACY_TABLES };
