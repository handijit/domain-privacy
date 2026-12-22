import { DatabaseSync } from "node:sqlite";

import { defineTable } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  createDataContext,
  createStore,
  migrateDataTables,
} from "@handijitcom/data/sqlite";
import { expect, test } from "vitest";

import { createPrivacyService, migratePrivacySchema } from "../lib/sqlite";

import { findText } from "../lib/testing";

// The README's quick start, as written there.
test("quick start", async () => {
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
  expect(privacy.consents.has(patient, "photo")).toBe(true);
  privacy.consents.withdraw({
    contactId: patient,
    notice: "photo",
    channel: "verbal",
  });

  // What destroying the patient would do, then doing it.
  expect(
    privacy.disposal.plan({ subject: "party.contact", id: patient }).outcome
  ).toBe("ready");
  const run = await privacy.disposal.execute({
    reason: "request",
    items: [{ subject: "party.contact", id: patient }],
  });
  expect(run.items[0]?.outcome).toBe("done");
  expect(findText(db, "Zeynep")).toEqual([]);
});
