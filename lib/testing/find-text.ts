import type { SqlConnection } from "@handijitcom/data/sqlite";

/** Where a text was found: a table and its column, with how many rows hold it. */
type TextHit = {
  readonly table: string;
  readonly column: string;
  readonly rows: number;
};

const quoted = (name: string): string => `"${name.replaceAll('"', '""')}"`;

/**
 * Looks for texts in every column of every table of a file, data's journal and the full-text
 * indexes' own tables included: what an engine's test asserts empty after a person was
 * destroyed. Letter case counts; give the folded form too to look into `search` columns.
 */
const findText = (db: SqlConnection, ...texts: string[]): TextHit[] =>
  (
    db
      .prepare(
        `SELECT m.name AS "table", c.name AS "column"
           FROM sqlite_schema m, pragma_table_info(m.name) c
          WHERE m.type = 'table' AND m.sql NOT LIKE 'CREATE VIRTUAL TABLE%'
          ORDER BY m.name, c.cid`
      )
      .all() as { table: string; column: string }[]
  ).flatMap(({ table, column }) => {
    const { rows } = db
      .prepare(
        `SELECT COUNT(*) AS rows FROM ${quoted(table)} WHERE ${texts
          .map(
            () => `instr(CAST(${quoted(column)} AS BLOB), CAST(? AS BLOB)) > 0`
          )
          .join(" OR ")}`
      )
      .get(...texts) as { rows: number };
    return rows === 0 ? [] : [{ table, column, rows }];
  });

export { findText };
export type { TextHit };
