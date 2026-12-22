import { DatabaseSync } from "node:sqlite";

import { migrateDataTables } from "@handijitcom/data/sqlite";
import { expect, test } from "vitest";

import {
  migratePrivacySchema,
  PRIVACY_MODULE,
  PRIVACY_SCHEMA_SQL,
  PRIVACY_SCHEMA_STEPS,
  PRIVACY_SCHEMA_VERSION,
  PRIVACY_TABLES,
  privacySchemaVersion,
} from "../../lib/sqlite";

test("one step, idempotent, inside the host's transaction", () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  expect(privacySchemaVersion(db)).toBe(0);
  let calls = 0;
  expect(
    migratePrivacySchema(db, {
      transaction: (work) => {
        calls += 1;
        return work();
      },
    })
  ).toEqual({ from: 0, to: 1 });
  expect(calls).toBe(1);
  expect(migratePrivacySchema(db)).toEqual({ from: 1, to: 1 });
  expect(privacySchemaVersion(db)).toBe(PRIVACY_SCHEMA_VERSION);
  expect(PRIVACY_SCHEMA_STEPS).toEqual([PRIVACY_SCHEMA_SQL]);
});

test("the module declares every table with exactly its columns", () => {
  const db = new DatabaseSync(":memory:");
  migrateDataTables(db);
  migratePrivacySchema(db);
  expect(PRIVACY_MODULE).toMatchObject({
    name: "privacy",
    layer: "domain",
    steps: PRIVACY_SCHEMA_STEPS,
    after: [],
  });
  const made = (
    db
      .prepare(
        "SELECT name FROM sqlite_schema WHERE type = 'table' AND name LIKE 'privacy_%'"
      )
      .all() as { name: string }[]
  ).map(({ name }) => name);
  expect(PRIVACY_MODULE.tables.map(({ name }) => name).sort()).toEqual(
    made.sort()
  );
  const common = ["id", "version", "created_at", "updated_at", "deleted_at"];
  for (const table of Object.values(PRIVACY_TABLES)) {
    const columns = (
      db.prepare(`PRAGMA table_info(${table.name})`).all() as {
        name: string;
        notnull: number;
      }[]
    ).filter(({ name }) => !table.commonColumns || !common.includes(name));
    expect(columns.map(({ name }) => name).sort()).toEqual(
      Object.keys(table.columns).sort()
    );
  }
});
