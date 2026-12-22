import type { Row, TableDefinition } from "@handijitcom/data";
import { createStore, readCompany } from "@handijitcom/data/sqlite";
import type {
  DataContext,
  SqlStatement,
  SqlValue,
  Store,
} from "@handijitcom/data/sqlite";
import { instantToZonedTime, zonedTimeToInstant } from "@handijitcom/date";

import {
  createChecker,
  KVKK_FIGURES,
  mergePrivacyTexts,
  privacyError,
} from "@handijitcom/domain-privacy";
import type {
  Checker,
  DisposalSubject,
  FieldErrors,
  IndexedRow,
  PrivacyEvent,
  PrivacyRefusal,
  PrivacyTextOverrides,
  PrivacyTexts,
  PurgeReport,
} from "@handijitcom/domain-privacy";

import { PRIVACY_TABLES } from "./tables";

/** Who may answer for a person on a day, as the engine knows from their relatives. */
type Representation = {
  /** The person cannot answer for themselves (a child, someone under guardianship). */
  readonly required: boolean;
  /** The cards that may answer for them; left out, any relative is taken. */
  readonly contactIds?: readonly string[];
};

/** Options of `createPrivacyService`. */
type PrivacyServiceOptions = {
  /** The kinds of record that can be destroyed. */
  subjects?: readonly DisposalSubject[];
  /**
   * The program's table declarations. References declared there without a foreign key, and the
   * polymorphic ones (`<x>_type`, `<x>_id`), are then looked for too before a record goes.
   */
  tables?: readonly TableDefinition[];
  /**
   * What the user calls the rows of a table, in the singular ("randevu", "ödeme"): a hold of rows
   * nobody claims names them so. A table without a word is counted as "kayıt", never named.
   */
  tableNames?: Readonly<Record<string, string>>;
  /** The kind whose id is a consent's `contactId`; its consents go with it. Default `party.contact`. */
  personSubject?: string;
  /** Who may answer for a person; without it any answer is taken as given. */
  representation?: (contactId: string, on: string) => Representation;
  /**
   * The program's own search index (data's `createSearchIndex`): `remove` before a row goes or
   * changes, `put` after an anonymised one changed.
   */
  searchIndex?: {
    readonly remove: (row: IndexedRow) => void;
    readonly put: (row: IndexedRow) => void;
  };
  /**
   * What must happen outside the database before a run counts as finished: the attachment files
   * nobody uses any more deleted, a full copy of an encrypted file written. Awaited; a rejection
   * leaves the run unfinished and the next `resume` calls it again, so it must be repeatable.
   */
  afterPurge?: (report: PurgeReport) => void | Promise<void>;
  /**
   * The interval of periodic destruction in months, 1 to 6 (regulation article 11); default 3,
   * which also fits a business that has no retention policy.
   */
  periodicIntervalMonths?: number;
  /** The company's time zone; default the file's company record, else `Europe/Istanbul`. */
  timeZone?: string;
  texts?: PrivacyTextOverrides;
  /** Told of every write inside its transaction; a throw undoes the write. */
  onEvent?: (event: PrivacyEvent) => void;
};

/** What the parts of the service share. */
type Context = {
  readonly data: DataContext;
  readonly options: PrivacyServiceOptions;
  readonly texts: PrivacyTexts;
  readonly stores: Readonly<
    Record<Exclude<keyof typeof PRIVACY_TABLES, "schema">, Store>
  >;
  readonly get: <T = Row>(sql: string, ...params: SqlValue[]) => T | undefined;
  readonly all: <T = Row>(sql: string, ...params: SqlValue[]) => T[];
  readonly emit: (event: PrivacyEvent) => void;
  readonly fail: (
    reason: PrivacyRefusal,
    values?: Readonly<Record<string, string>>
  ) => never;
  /** Runs checks over an input and refuses with `INVALID` when any found a problem. */
  readonly check: <T>(read: (checker: Checker) => T) => T;
  /** The company's day at an instant (default now). */
  readonly dayOf: (instant?: string) => string;
  /** The instant a calendar day starts at the company. */
  readonly dayStart: (day: string) => string;
};

const createContext = (
  data: DataContext,
  options: PrivacyServiceOptions
): Context => {
  const texts = mergePrivacyTexts(options.texts);
  const timeZone =
    options.timeZone ?? readCompany(data)?.time_zone ?? "Europe/Istanbul";
  const interval =
    options.periodicIntervalMonths ?? KVKK_FIGURES.withoutPolicyMaxMonths;
  if (
    !Number.isInteger(interval) ||
    interval < 1 ||
    interval > KVKK_FIGURES.periodicDestructionMaxMonths
  )
    throw new TypeError(
      "createPrivacyService: periodicIntervalMonths is a whole number from 1 to 6"
    );
  // Prepared once per SQL text; the texts are a fixed set per program (its tables and anchors).
  const statements = new Map<string, SqlStatement>();
  const prepare = (sql: string): SqlStatement => {
    const known = statements.get(sql) ?? data.db.prepare(sql);
    statements.set(sql, known);
    return known;
  };
  const store = (table: keyof Context["stores"]): Store =>
    createStore(data, PRIVACY_TABLES[table]);
  return {
    data,
    options: { ...options, periodicIntervalMonths: interval },
    texts,
    stores: {
      notice: store("notice"),
      revision: store("revision"),
      consent: store("consent"),
      rule: store("rule"),
      destruction: store("destruction"),
      destructionItem: store("destructionItem"),
    },
    get: <T = Row>(sql: string, ...params: SqlValue[]) =>
      prepare(sql).get(...params) as T | undefined,
    all: <T = Row>(sql: string, ...params: SqlValue[]) =>
      prepare(sql).all(...params) as T[],
    emit: (event) => options.onEvent?.(event),
    fail: (reason, values) => {
      throw privacyError(texts, reason, values);
    },
    check: (read) => {
      const checker = createChecker(texts);
      const value = read(checker);
      const fields: FieldErrors = checker.errors;
      if (Object.keys(fields).length > 0)
        throw privacyError(texts, "invalid", {}, { fields });
      return value;
    },
    dayOf: (instant) =>
      instantToZonedTime(Date.parse(instant ?? data.now()), { timeZone }).date,
    dayStart: (day) =>
      new Date(zonedTimeToInstant(day, "00:00", { timeZone })).toISOString(),
  };
};

export { createContext };
export type { Context, PrivacyServiceOptions, Representation };
