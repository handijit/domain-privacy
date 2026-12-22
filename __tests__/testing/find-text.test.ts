import { DatabaseSync } from "node:sqlite";

import { expect, test } from "vitest";

import { findText } from "../../lib/testing";

test("finds a text in any column of any table, with the rows that hold it", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(`CREATE TABLE "a ""b" (x, "y z");
    INSERT INTO "a ""b" VALUES ('Zeynep K', 5), ('zeynep', X'5A65796E6570'), (NULL, 'Ali');
    CREATE VIRTUAL TABLE f USING fts5 (words);
    INSERT INTO f VALUES ('Zeynep');`);
  expect(
    findText(db, "Zeynep").filter(({ table }) => table[0] === "a")
  ).toEqual([
    { table: 'a "b', column: "x", rows: 1 },
    { table: 'a "b', column: "y z", rows: 1 },
  ]);
  expect(
    findText(db, "Zeynep").some(({ table }) => table === "f_content")
  ).toBe(true);
  expect(findText(db, "Zeynep", "zeynep")[0]?.rows).toBe(2);
  expect(findText(db, "Mehmet")).toEqual([]);
});
