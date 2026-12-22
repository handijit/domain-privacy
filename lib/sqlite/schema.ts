import {
  COMMON_COLUMNS_SQL,
  migrateModule,
  moduleSchemaVersion,
} from "@handijitcom/data/sqlite";
import type {
  ModuleStep,
  SqlConnection,
  Transaction,
} from "@handijitcom/data/sqlite";

import {
  CONSENT_CHANNELS,
  CONSENT_STATES,
  COUNT_FROM,
  DISPOSAL_METHODS,
  DISPOSAL_OUTCOMES,
  DISPOSAL_REASONS,
  NOTICE_KINDS,
  RETENTION_UNITS,
} from "@handijitcom/domain-privacy";

import { PRIVACY_TABLES } from "./tables";

const oneOf = (column: string, list: readonly string[]): string =>
  `CHECK (${column} IN (${list.map((value) => `'${value}'`).join(", ")}))`;

/**
 * The module's tables (declared in `PRIVACY_TABLES`). The person is `party_contact` of another
 * package: an id, no foreign key. Inside the module references are foreign keys.
 */
const PRIVACY_SCHEMA_SQL = `
CREATE TABLE privacy_notice (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 64),
  kind TEXT NOT NULL ${oneOf("kind", NOTICE_KINDS)},
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  language TEXT NOT NULL
);
CREATE UNIQUE INDEX privacy_notice_code_idx ON privacy_notice (code) WHERE deleted_at IS NULL;

CREATE TABLE privacy_notice_revision (
  ${COMMON_COLUMNS_SQL},
  notice_id TEXT NOT NULL REFERENCES privacy_notice (id),
  revision INTEGER NOT NULL CHECK (revision >= 1),
  text TEXT NOT NULL CHECK (length(text) >= 1),
  text_hash TEXT NOT NULL CHECK (length(text_hash) = 64),
  effective_on TEXT NOT NULL CHECK (effective_on GLOB '????-??-??'),
  note TEXT
);
CREATE INDEX privacy_notice_revision_notice_idx
  ON privacy_notice_revision (notice_id, revision, id);

CREATE TABLE privacy_consent (
  ${COMMON_COLUMNS_SQL},
  contact_id TEXT NOT NULL CHECK (length(contact_id) = 36),
  notice_id TEXT NOT NULL REFERENCES privacy_notice (id),
  revision_id TEXT NOT NULL REFERENCES privacy_notice_revision (id),
  decision TEXT NOT NULL ${oneOf("decision", CONSENT_STATES)},
  channel TEXT ${oneOf("channel", CONSENT_CHANNELS)},
  decided_at TEXT NOT NULL,
  given_by_contact_id TEXT CHECK (length(given_by_contact_id) = 36),
  given_by_name TEXT,
  given_by_relation TEXT,
  evidence_hash TEXT CHECK (length(evidence_hash) = 64),
  note TEXT,
  CHECK ((decision = 'lapsed') = (channel IS NULL))
);
CREATE INDEX privacy_consent_contact_idx
  ON privacy_consent (contact_id, notice_id, decided_at, created_at, id);
CREATE INDEX privacy_consent_notice_idx
  ON privacy_consent (notice_id, contact_id, decided_at, created_at, id);
CREATE INDEX privacy_consent_giver_idx
  ON privacy_consent (given_by_contact_id) WHERE given_by_contact_id IS NOT NULL;

CREATE TABLE privacy_retention_rule (
  ${COMMON_COLUMNS_SQL},
  subject_type TEXT NOT NULL,
  anchor TEXT NOT NULL,
  period INTEGER NOT NULL CHECK (period >= 1),
  unit TEXT NOT NULL ${oneOf("unit", RETENTION_UNITS)},
  count_from TEXT NOT NULL ${oneOf("count_from", COUNT_FROM)},
  method TEXT NOT NULL ${oneOf("method", DISPOSAL_METHODS)},
  legal_basis TEXT NOT NULL CHECK (length(legal_basis) >= 1),
  note TEXT,
  active INTEGER NOT NULL CHECK (active IN (0, 1))
);
CREATE UNIQUE INDEX privacy_retention_rule_subject_idx
  ON privacy_retention_rule (subject_type) WHERE deleted_at IS NULL;

CREATE TABLE privacy_destruction (
  ${COMMON_COLUMNS_SQL},
  reason TEXT NOT NULL ${oneOf("reason", DISPOSAL_REASONS)},
  cleaned_at TEXT,
  finished_at TEXT
);
CREATE INDEX privacy_destruction_time_idx ON privacy_destruction (created_at, id);
CREATE INDEX privacy_destruction_open_idx
  ON privacy_destruction (created_at, id) WHERE finished_at IS NULL;

CREATE TABLE privacy_destruction_item (
  ${COMMON_COLUMNS_SQL},
  destruction_id TEXT NOT NULL REFERENCES privacy_destruction (id),
  subject_type TEXT NOT NULL,
  subject_id TEXT NOT NULL CHECK (length(subject_id) = 36),
  rule_id TEXT REFERENCES privacy_retention_rule (id),
  method TEXT NOT NULL ${oneOf("method", DISPOSAL_METHODS)},
  outcome TEXT ${oneOf("outcome", DISPOSAL_OUTCOMES)},
  details TEXT CHECK (json_valid(details)),
  settled_at TEXT,
  CHECK (outcome IS NULL OR (settled_at IS NOT NULL AND details IS NOT NULL))
);
CREATE INDEX privacy_destruction_item_run_idx ON privacy_destruction_item (destruction_id, id);
CREATE INDEX privacy_destruction_item_subject_idx
  ON privacy_destruction_item (subject_type, subject_id, outcome);
`;

/** The steps, in order: step `n` takes the tables from version `n - 1` to `n`. */
const PRIVACY_SCHEMA_STEPS: readonly ModuleStep[] = Object.freeze([
  PRIVACY_SCHEMA_SQL,
]);

/** The version this package's service expects. */
const PRIVACY_SCHEMA_VERSION = PRIVACY_SCHEMA_STEPS.length;

/** Options of `migratePrivacySchema`. */
type MigratePrivacyOptions = {
  /** The host's transaction helper; default savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the module's tables to `PRIVACY_SCHEMA_VERSION` (data's `migrateModule`, version in
 * `privacy_schema`), after `migrateDataTables`. Idempotent; a newer file throws data's
 * `SchemaTooNewError`.
 */
const migratePrivacySchema = (
  db: SqlConnection,
  { transaction }: MigratePrivacyOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "privacy",
    steps: PRIVACY_SCHEMA_STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/** The module as an engine's migration chain takes it (engine-kit's `defineEngineModule`). */
const PRIVACY_MODULE = Object.freeze({
  name: "privacy",
  layer: "domain",
  tables: Object.freeze(Object.values(PRIVACY_TABLES)),
  steps: PRIVACY_SCHEMA_STEPS,
  after: Object.freeze([]),
} as const);

/** The version of the module's tables in `db` (0: none). Reads only. */
const privacySchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "privacy");

export {
  migratePrivacySchema,
  PRIVACY_MODULE,
  PRIVACY_SCHEMA_SQL,
  PRIVACY_SCHEMA_STEPS,
  PRIVACY_SCHEMA_VERSION,
  privacySchemaVersion,
};
export type { MigratePrivacyOptions };
