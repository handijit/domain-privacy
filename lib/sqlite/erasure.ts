import { searchText } from "@handijitcom/data";
import type { Row, TableDefinition } from "@handijitcom/data";
import { hasTable, purgeRecord } from "@handijitcom/data/sqlite";

import type {
  DisposalGroup,
  ReplacementValues,
} from "@handijitcom/domain-privacy";

import type { Context } from "./context";
import { checkValues, keyOf, nameOf, typeOf } from "./subjects";

/** Rows of one table and what becomes of them: a group, its values asked per row. */
type Work = {
  readonly table: TableDefinition;
  readonly ids: readonly string[];
  readonly action: DisposalGroup["action"];
  readonly valuesOf: (id: string) => ReplacementValues;
  readonly basis: string | null;
  readonly until: string | null;
  readonly dispose?: (id: string, reason: string) => void;
  /** The rows the owner destroys with these. */
  readonly includes: readonly {
    readonly table: TableDefinition;
    readonly ids: readonly string[];
  }[];
};

/** A column that points at another table's rows. */
type Reference = {
  readonly table: string;
  readonly column: string;
  /** SQLite holds it to its target. */
  readonly enforced: boolean;
  /** For a polymorphic reference: the column that names the kind of record, and the kind. */
  readonly kind: { readonly column: string; readonly value: string } | null;
};

/** Rows that point at what is destroyed and would be left behind or lost unseen. */
type Unclaimed = { readonly table: string; readonly count: number };

type Erasure = {
  /** The rows of a group that are there. */
  readonly present: (
    table: TableDefinition,
    ids: readonly string[]
  ) => string[];
  readonly unclaimed: (works: readonly Work[]) => Unclaimed[];
  /** Destroys the rows, inside the caller's transaction. */
  readonly erase: (works: readonly Work[], reason: string) => void;
  /** Takes what the destroyed rows left in the file's pages, search indexes and log. */
  readonly cleanFile: () => void;
};

/** A name read from the database's own schema, quoted. */
const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

const removes = ({ action }: Work): boolean =>
  action === "delete" || action === "owner";

/** Every row a work claims: its own and the ones its owner takes along. */
const claimsOf = (work: Work): Work["includes"] => [work, ...work.includes];

const createErasure = ({ data, options, all, fail }: Context): Erasure => {
  const { db } = data;

  const present: Erasure["present"] = (table, ids) => {
    const key = keyOf(table);
    return all<{ id: string }>(
      `SELECT ${key} AS id FROM ${nameOf(table)}
        WHERE ${key} IN (SELECT value FROM json_each(?)) ORDER BY ${key}`,
      JSON.stringify(ids)
    ).map(({ id }) => id);
  };

  /**
   * The columns that point at a table: the foreign keys of the file, and of the declared tables
   * the references without one and the polymorphic pairs. The module's own rows and data's are
   * handled apart.
   */
  const referencesTo = (target: TableDefinition): Reference[] => {
    const enforced = all<{ name: string; column: string }>(
      `SELECT m.name AS name, f."from" AS column
         FROM sqlite_schema m, pragma_foreign_key_list(m.name) f
        WHERE m.type = 'table' AND f."table" = ? AND COALESCE(f."to", ?) = ?`,
      target.name,
      keyOf(target),
      keyOf(target)
    ).map(({ name, column }): Reference => ({
      table: name,
      column,
      enforced: true,
      kind: null,
    }));
    const declared = (options.tables ?? [])
      .filter(
        ({ name }) =>
          !name.startsWith("data_") &&
          !name.startsWith("privacy_") &&
          hasTable(db, name)
      )
      .flatMap((table) =>
        Object.entries(table.columns).flatMap(([column, spec]): Reference[] => {
          const kind = column.replace(/_id$/, "_type");
          if (spec.references === target.name)
            return enforced.some(
              (known) => known.table === table.name && known.column === column
            )
              ? []
              : [{ table: table.name, column, enforced: false, kind: null }];
          return kind !== column && Object.hasOwn(table.columns, kind)
            ? [
                {
                  table: table.name,
                  column,
                  enforced: false,
                  kind: { column: kind, value: typeOf(target) },
                },
              ]
            : [];
        })
      );
    return [...enforced, ...declared];
  };

  const unclaimed: Erasure["unclaimed"] = (works) => {
    const claims = new Map<string, { key: string; rows: Map<string, Work> }>();
    for (const work of works)
      for (const { table, ids } of claimsOf(work)) {
        const claim = claims.get(table.name) ?? {
          key: keyOf(table),
          rows: new Map<string, Work>(),
        };
        claims.set(table.name, claim);
        for (const id of ids) {
          if (claim.rows.has(id))
            throw new TypeError(
              `disposal: a row of ${table.name} is named twice`
            );
          claim.rows.set(id, work);
        }
      }
    const found = new Map<string, Set<number | string>>();
    for (const work of works) {
      if (work.action === "keep" || work.action === "detach") continue;
      for (const { table, ids } of claimsOf(work))
        for (const { table: name, column, enforced, kind } of referencesTo(
          table
        )) {
          const claim = claims.get(name);
          const key = claim === undefined ? "rowid" : claim.key;
          const rows = all<{ id: string | number }>(
            `SELECT ${key} AS id FROM ${quoted(name)}
              WHERE ${quoted(column)} IN (SELECT value FROM json_each(?))
                ${kind === null ? "" : `AND ${quoted(kind.column)} = ?`}`,
            JSON.stringify(ids),
            ...(kind === null ? [] : [kind.value])
          );
          for (const { id } of rows) {
            const owner = claim?.rows.get(String(id));
            // A row that stays must let go of a deleted row SQLite holds it to.
            const letsGo =
              owner !== undefined &&
              (!enforced ||
                !removes(work) ||
                removes(owner) ||
                Object.hasOwn(owner.valuesOf(String(id)), column));
            if (!letsGo)
              found.set(name, (found.get(name) ?? new Set()).add(id));
          }
        }
    }
    return [...found].map(([table, rows]) => ({ table, count: rows.size }));
  };

  /** The removals with a table before the ones it points at; a cycle breaks where it is met. */
  const childrenFirst = (works: readonly Work[]): Work[] => {
    const waiting = [...works];
    const ordered: Work[] = [];
    while (waiting.length > 0) {
      const free = waiting.findIndex((work) => {
        const pointers = new Set(
          referencesTo(work.table).map(({ table }) => table)
        );
        return !waiting.some(
          (other) =>
            other.table.name !== work.table.name &&
            pointers.has(other.table.name)
        );
      });
      ordered.push(...waiting.splice(Math.max(free, 0), 1));
    }
    return ordered;
  };

  /**
   * After a detached row's columns changed outside its store: the folded search text follows them,
   * and the version moves on, so a form opened before cannot write the old values back. (An
   * anonymised row's follow in data's `purgeRecord`.)
   */
  const refresh = (table: TableDefinition, id: string): void => {
    if (!table.commonColumns) return;
    const name = nameOf(table);
    db.prepare(
      `UPDATE ${name} SET version = version + 1, updated_at = ? WHERE id = ?`
    ).run(data.now(), id);
    if (table.search.length === 0) return;
    const row = db.prepare(`SELECT * FROM ${name} WHERE id = ?`).get(id) as Row;
    const text = searchText(
      ...table.search.map((column) =>
        row[column] === null ? null : String(row[column])
      )
    );
    db.prepare(`UPDATE ${name} SET search = ? WHERE id = ?`).run(text, id);
  };

  /** Runs a change of a row between leaving the program's own index and coming back to it. */
  const indexed = (
    table: TableDefinition,
    id: string,
    change: () => void,
    stays: boolean
  ): void => {
    const index = options.searchIndex;
    if (index === undefined || !table.commonColumns) return change();
    const { rowid } = db
      .prepare(`SELECT rowid AS rowid FROM ${nameOf(table)} WHERE id = ?`)
      .get(id) as { rowid: number };
    index.remove({ table: table.name, id, rowid });
    change();
    if (stays) index.put({ table: table.name, id, rowid });
  };

  const change = (work: Work, id: string, reason: string): void => {
    const { table } = work;
    const values = work.valuesOf(id);
    checkValues(table, values);
    if (work.action === "anonymize")
      purgeRecord(data, { table, id, anonymize: values, reason });
    else {
      const columns = Object.keys(values);
      db.prepare(
        `UPDATE ${nameOf(table)} SET ${columns.map((column) => `${column} = ?`).join(", ")}
          WHERE ${keyOf(table)} = ?`
      ).run(...Object.values(values), id);
      // A `purge` entry, not an update: no undo takes it back, and it names no person.
      data.journal.append({
        table: table.name,
        rowId: id,
        op: "purge",
        version: null,
        changes: { detached: columns },
        reason,
      });
      refresh(table, id);
    }
  };

  /** Whether the journal still holds values of the row, the entries data packed at rest included. */
  const isJournaled = (table: string, rowId: string): boolean => {
    for (let after = 0; ;) {
      const page = data.journal.read({ table, rowId, after });
      const last = page.at(-1);
      if (last === undefined) return false;
      if (
        page.some(
          ({ op, changes }) => op !== "purge" && !("$redacted" in changes)
        )
      )
        return true;
      after = last.seq;
    }
  };

  /** The owner's own destruction is taken at its word only once nothing of the row is left. */
  const checkGone = (work: Work): void => {
    for (const { table, ids } of claimsOf(work)) {
      const left =
        present(table, ids).length > 0 ||
        ids.some((id) => isJournaled(table.name, id));
      if (left)
        throw new TypeError(
          `disposal: the owner of ${table.name} left a row or its journal values behind`
        );
    }
  };

  const erase: Erasure["erase"] = (works, reason) => {
    // Rows that point at each other go together; what is left pointing is checked below.
    db.exec("PRAGMA defer_foreign_keys = ON");
    try {
      for (const work of works)
        if (work.action === "anonymize" || work.action === "detach")
          for (const id of work.ids)
            indexed(work.table, id, () => change(work, id, reason), true);
      for (const work of childrenFirst(works.filter(removes))) {
        const { table, dispose } = work;
        for (const id of work.ids)
          indexed(
            table,
            id,
            () =>
              dispose === undefined
                ? purgeRecord(data, { table, id, reason })
                : dispose(id, reason),
            false
          );
        if (dispose !== undefined) checkGone(work);
      }
      const [left] = unclaimed(works);
      if (left !== undefined)
        throw new TypeError(
          `disposal: ${left.table} still points at a destroyed row`
        );
    } finally {
      db.exec("PRAGMA defer_foreign_keys = OFF");
    }
  };

  return {
    present,
    unclaimed,
    erase,
    cleanFile: () => {
      // A deleted row's words stay in an FTS5 index's segments until they are written anew.
      for (const { name } of all<{ name: string }>(
        `SELECT name FROM sqlite_schema WHERE type = 'table'
            AND sql LIKE 'CREATE VIRTUAL TABLE%USING fts5%' ORDER BY name`
      )) {
        const index = quoted(name);
        data.transaction(() => {
          db.exec(
            `INSERT INTO ${index} (${index}, rank) VALUES ('secure-delete', 1)`
          );
          db.exec(`INSERT INTO ${index} (${index}) VALUES ('optimize')`);
        });
      }
      // Deleted cells, and the copies SQLite left in a page's free space when it once split, go
      // only when the file is written anew. Rows keep their rowid: every table has an indexed key.
      db.exec("VACUUM");
      // The write-ahead log holds the pages as they were.
      const { busy } = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get() as {
        busy: number;
      };
      if (busy !== 0) fail("cleanupBusy");
    },
  };
};

export { createErasure };
export type { Work };
