import { columnsOf } from "@handijitcom/data";
import type { TableDefinition } from "@handijitcom/data";
import { identifier } from "@handijitcom/data/sqlite";

import type {
  DisposalAnchor,
  DisposalSubject,
  ReplacementValues,
} from "@handijitcom/domain-privacy";

const TYPE_PATTERN = /^[a-z][a-z0-9]*\.[a-z][a-z0-9_]*$/;
/** Columns a package derives from another: they carry its value on (`name_key`, `phone_e164`). */
const DERIVED_SUFFIXES = ["key", "sort", "e164"];

/** The one key column of a table. */
const keyOf = (table: TableDefinition): string => {
  if (table.key.length !== 1)
    throw new TypeError(
      `disposal: ${table.name} has a key of several columns; its owner must destroy its rows`
    );
  return identifier(table.key[0] as string, "column name");
};

const nameOf = (table: TableDefinition): string =>
  identifier(table.name, "table name");

/** A polymorphic reference's type for a table's rows (ORTAK §2): `party_contact` → `party.contact`. */
const typeOf = (table: TableDefinition): string => table.name.replace("_", ".");

/**
 * Refuses replacement values that would leave the person behind or cannot be stored: an unknown
 * column, an empty value where there must be one, or a column whose derived copy keeps the old
 * value. A mistake of the program, so a `TypeError`.
 */
const checkValues = (
  table: TableDefinition,
  values: ReplacementValues
): void => {
  const columns = Object.keys(values);
  const refuse = (problem: string): never => {
    throw new TypeError(`disposal: ${table.name}: ${problem}`);
  };
  if (columns.length === 0) refuse("the values name no column");
  for (const column of columns) {
    const spec = Object.hasOwn(table.columns, column)
      ? table.columns[column]
      : undefined;
    if (spec === undefined) return refuse(`there is no column ${column}`);
    if (values[column] === null && spec.nullable !== true)
      refuse(`${column} cannot be empty; give a replacement`);
    for (const suffix of DERIVED_SUFFIXES) {
      const copy = `${column}_${suffix}`;
      if (Object.hasOwn(table.columns, copy) && !Object.hasOwn(values, copy))
        refuse(`${copy} would keep the value of ${column}`);
    }
  }
};

/** The declared kinds by type, checked once when the service is made. */
const readSubjects = (
  subjects: readonly DisposalSubject[]
): ReadonlyMap<string, DisposalSubject> => {
  const known = new Map<string, DisposalSubject>();
  for (const subject of subjects) {
    if (!TYPE_PATTERN.test(subject.type) || known.has(subject.type))
      throw new TypeError(
        `createPrivacyService: subject type ${JSON.stringify(subject.type)} is not a new <package>.<entity>`
      );
    if (!subject.table.commonColumns)
      throw new TypeError(
        `createPrivacyService: ${subject.table.name} has no common columns, so it cannot be a subject`
      );
    known.set(subject.type, subject);
  }
  return known;
};

/** A subject's anchor by name: one it declares, or a date column of its table. */
const anchorOf = (
  subject: DisposalSubject,
  name: string
): DisposalAnchor | undefined => {
  if (Object.hasOwn(subject.anchors ?? {}, name))
    return subject.anchors?.[name];
  const columns = columnsOf(subject.table);
  const type = Object.hasOwn(columns, name) ? columns[name]?.type : undefined;
  return type === "date" || type === "instant"
    ? { sql: `t.${identifier(name, "column name")}`, type }
    : undefined;
};

export { anchorOf, checkValues, keyOf, nameOf, readSubjects, typeOf };
