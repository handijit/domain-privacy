// The module's closed lists and dated figures. Every list is also a CHECK constraint of the
// tables (lib/sqlite/schema.ts), so a value outside it cannot reach the file.

/**
 * What a published text is (KVKK article 10; the notice communiqué's article 5(1)(f)):
 *
 * - `notice`: a privacy notice (aydınlatma metni). A person is told; they do not agree to it, so
 *   what is recorded is that they were informed (`acknowledged`).
 * - `consent`: an explicit consent text (açık rıza metni) for one purpose, given, refused or
 *   later withdrawn. The communiqué asks for the notice and the consent to be done separately,
 *   so a consent is always its own text, never a box on the notice.
 */
const NOTICE_KINDS = ["notice", "consent"] as const;

/** What a person did with a text; rows are only added, so a withdrawal leaves the consent it ends. */
const DECISIONS = ["acknowledged", "given", "refused", "withdrawn"] as const;

/**
 * Every state a decision row can hold: a person's `DECISIONS`, and `lapsed`, which no person
 * decides: two merged cards disagreed, so the consent does not stand until the person is asked
 * again (`consents.moveContact`).
 */
const CONSENT_STATES = [...DECISIONS, "lapsed"] as const;

/**
 * How the person was informed or answered: signed on the screen (`signature`), a scanned
 * wet-ink form (`paper`) or a spoken statement (`verbal`).
 */
const CONSENT_CHANNELS = ["signature", "paper", "verbal"] as const;

/** The unit of a retention period. */
const RETENTION_UNITS = ["day", "month", "year"] as const;

/**
 * Where a period starts: on the anchor's own day, or on the 1 January after it (`year_end`), as
 * the tax procedure law (article 253) and the commercial code (article 82(6)) count.
 */
const COUNT_FROM = ["anchor", "year_end"] as const;

/** How a record is destroyed: its row is deleted, or it stays with its personal columns replaced. */
const DISPOSAL_METHODS = ["delete", "anonymize"] as const;

/**
 * Why a disposal is carried out. A closed list, never a sentence: the destruction record must
 * hold no personal data, and a typed reason names people.
 */
const DISPOSAL_REASONS = ["retention", "request"] as const;

/** What a disposal does with a group of rows (`DisposalGroup`). */
const GROUP_ACTIONS = [
  "delete",
  "anonymize",
  "detach",
  "keep",
  "owner",
] as const;

/**
 * What happened to one record of a run: `done`; `blocked` by a hold (`causes`); `already`
 * destroyed by an earlier run; `missing`: no such record.
 */
const DISPOSAL_OUTCOMES = ["done", "blocked", "already", "missing"] as const;

/**
 * Legal figures, each read from its official source (docs/SOURCES.md) on `checkedOn`. They are
 * offered, never applied as a rule: which one binds a record is the business's to say.
 */
const KVKK_FIGURES = Object.freeze({
  checkedOn: "2026-12-22",
  /** Destruction regulation article 11(2): the longest interval between periodic destructions. */
  periodicDestructionMaxMonths: 6,
  /** Article 11(3): the time a business without a retention policy has. */
  withoutPolicyMaxMonths: 3,
  /** Article 7(3): how long the destruction records are kept, at least. */
  destructionRecordMinYears: 3,
  /** KVKK article 13(2), regulation article 12: a person's request is concluded within. */
  requestResponseDays: 30,
  /** Tax procedure law (213) article 253: books and documents; counted from `year_end`. */
  taxDocumentYears: 5,
  /** Commercial code (6102) article 82(5) and (6): a merchant's; counted from `year_end`. */
  commercialDocumentYears: 10,
  /** Personal health data regulation article 11(2): a deceased person's health data, at least. */
  deceasedHealthDataMinYears: 30,
});

/** Lengths and sizes the checks hold an input to. */
const LIMITS = Object.freeze({
  /** A notice or consent text (characters). */
  text: 100_000,
  title: 200,
  code: 64,
  note: 1_000,
  /** A person's name (someone who answered for a child). */
  name: 200,
  relation: 120,
  legalBasis: 500,
  /** The largest retention period, by unit (a hundred years). */
  period: Object.freeze({ day: 36_525, month: 1_200, year: 100 }),
  /** Records of one disposal run, and lines of the due list. */
  items: 10_000,
  /** Rows of one page of a list. */
  page: 500,
  /** People of one `consents.filter` call. */
  contacts: 10_000,
});

/** The code `notices.publish(text)` uses when none is given: the business's privacy notice. */
const DEFAULT_NOTICE_CODE = "kvkk";

export {
  CONSENT_CHANNELS,
  CONSENT_STATES,
  COUNT_FROM,
  DECISIONS,
  DEFAULT_NOTICE_CODE,
  DISPOSAL_METHODS,
  DISPOSAL_OUTCOMES,
  DISPOSAL_REASONS,
  GROUP_ACTIONS,
  KVKK_FIGURES,
  LIMITS,
  NOTICE_KINDS,
  RETENTION_UNITS,
};
