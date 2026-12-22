import { DatabaseSync } from "node:sqlite";

import { defineTable, searchText } from "@handijitcom/data";
import type { Row } from "@handijitcom/data";
import {
  COMMON_COLUMNS_SQL,
  createDataContext,
  createStore,
  mergeRecords,
  migrateDataTables,
  purgeRecord,
} from "@handijitcom/data/sqlite";
import type { DataContext } from "@handijitcom/data/sqlite";

import { isPrivacyError } from "../../lib/index";
import type {
  DisposalGroup,
  DisposalSubject,
  PrivacyRefusal,
} from "../../lib/index";
import type { PrivacyServiceOptions } from "../../lib/sqlite";
import { createPrivacyService, migratePrivacySchema } from "../../lib/sqlite";

// A small clinic as an engine would wire it: patients, their addresses (gone with the card by a
// cascade), visits, invoices the law keeps, a debt, documents linked by a polymorphic reference
// and the program's own full-text index.

const contact = defineTable({
  name: "party_contact",
  prefix: "party_",
  class: "main",
  columns: {
    name: { type: "text" },
    phone: { type: "text", nullable: true },
    guardian_id: { type: "id", nullable: true, references: "party_contact" },
  },
  search: ["name", "phone"],
  description: "A patient.",
});
const address = defineTable({
  name: "party_address",
  prefix: "party_",
  class: "main",
  columns: {
    contact_id: { type: "id", references: "party_contact" },
    line: { type: "text" },
  },
  description: "A patient's address.",
});
const visit = defineTable({
  name: "clinic_visit",
  prefix: "clinic_",
  class: "main",
  columns: {
    contact_id: { type: "id", references: "party_contact" },
    visited_on: { type: "date" },
    finding: { type: "text" },
  },
  description: "A visit.",
});
const invoice = defineTable({
  name: "sales_invoice",
  prefix: "sales_",
  class: "main",
  columns: {
    contact_id: { type: "id", nullable: true, references: "party_contact" },
    number: { type: "text" },
    issued_on: { type: "date" },
  },
  description: "An invoice.",
});
const document = defineTable({
  name: "attachment_document",
  prefix: "attachment_",
  class: "main",
  columns: { title: { type: "text" } },
  description: "A kept file.",
});
const link = defineTable({
  name: "attachment_link",
  prefix: "attachment_",
  class: "main",
  columns: {
    document_id: { type: "id", references: "attachment_document" },
    owner_type: { type: "text" },
    owner_id: { type: "id" },
  },
  description: "A file's bond with a record.",
});
const T = { contact, address, visit, invoice, document, link };

const SQL = `
CREATE TABLE party_contact (${COMMON_COLUMNS_SQL}, name TEXT NOT NULL, phone TEXT,
  guardian_id TEXT REFERENCES party_contact (id), search TEXT NOT NULL DEFAULT '');
CREATE TABLE party_address (${COMMON_COLUMNS_SQL},
  contact_id TEXT NOT NULL REFERENCES party_contact (id) ON DELETE CASCADE, line TEXT NOT NULL);
CREATE TABLE clinic_visit (${COMMON_COLUMNS_SQL},
  contact_id TEXT NOT NULL REFERENCES party_contact (id), visited_on TEXT NOT NULL,
  finding TEXT NOT NULL);
CREATE TABLE sales_invoice (${COMMON_COLUMNS_SQL}, contact_id TEXT, number TEXT NOT NULL,
  issued_on TEXT NOT NULL);
CREATE TABLE attachment_document (${COMMON_COLUMNS_SQL}, title TEXT NOT NULL);
CREATE TABLE attachment_link (${COMMON_COLUMNS_SQL},
  document_id TEXT NOT NULL REFERENCES attachment_document (id), owner_type TEXT NOT NULL,
  owner_id TEXT NOT NULL);
CREATE VIRTUAL TABLE contact_fts USING fts5 (search);
`;

/** 22 December 2026, 10:00 in Istanbul. */
const NOW = Date.parse("2026-12-22T07:00:00.000Z");

type Setup = {
  /** Further options, or a change of the subjects made of the fixture's own. */
  options?: PrivacyServiceOptions;
  patient?: Partial<DisposalSubject>;
  path?: string;
};

const setup = ({
  options = {},
  patient = {},
  path = ":memory:",
}: Setup = {}) => {
  const db = new DatabaseSync(path);
  db.exec("PRAGMA foreign_keys = ON");
  if (path !== ":memory:") db.exec("PRAGMA journal_mode = WAL");
  migrateDataTables(db);
  if (migratePrivacySchema(db).from === 0) db.exec(SQL);
  let now = Math.max(
    NOW,
    Date.parse(
      (
        db.prepare("SELECT MAX(at) AS at FROM data_journal").get() as {
          at: string | null;
        }
      ).at ?? "2000-01-01"
    ) + 1
  );
  const data: DataContext = createDataContext(db, { now: () => (now += 1) });
  const stores = {
    contact: createStore(data, contact),
    address: createStore(data, address),
    visit: createStore(data, visit),
    invoice: createStore(data, invoice),
    document: createStore(data, document),
    link: createStore(data, link),
  };
  /** What each patient owes, by id: the engine reads it from its accounts. */
  const debts = new Map<string, string>();
  const ids = (sql: string, ...params: string[]): string[] =>
    (db.prepare(sql).all(...params) as { id: string }[]).map(({ id }) => id);

  const records = (id: string): DisposalGroup[] => [
    {
      table: address,
      ids: ids("SELECT id FROM party_address WHERE contact_id = ?", id),
      action: "delete",
    },
    {
      table: visit,
      ids: ids("SELECT id FROM clinic_visit WHERE contact_id = ?", id),
      action: "delete",
    },
    {
      table: contact,
      ids: ids("SELECT id FROM party_contact WHERE guardian_id = ?", id),
      action: "detach",
      values: { guardian_id: null },
      basis: "yakınlık bağı",
    },
    {
      table: invoice,
      ids: ids("SELECT id FROM sales_invoice WHERE contact_id = ?", id),
      action: "detach",
      values: { contact_id: null },
      basis: "VUK 253",
      until: "2032-01-01",
    },
    {
      table: document,
      ids: ids(
        "SELECT document_id AS id FROM attachment_link WHERE owner_type = 'party.contact' AND owner_id = ?",
        id
      ),
      action: "owner",
      includes: [
        {
          table: link,
          ids: ids(
            "SELECT id FROM attachment_link WHERE owner_type = 'party.contact' AND owner_id = ?",
            id
          ),
        },
      ],
      dispose: (documentId, reason) => {
        for (const linkId of ids(
          "SELECT id FROM attachment_link WHERE document_id = ?",
          documentId
        ))
          purgeRecord(data, { table: link, id: linkId, reason });
        purgeRecord(data, { table: document, id: documentId, reason });
      },
    },
  ];
  const subjects: DisposalSubject[] = [
    {
      type: "party.contact",
      table: contact,
      anonymize: () => ({ name: "Anonim", phone: null }),
      anchors: {
        last_visit: {
          sql: "SELECT MAX(v.visited_on) FROM clinic_visit v WHERE v.contact_id = t.id",
          type: "date",
        },
      },
      records: ({ id }) => records(id),
      holds: ({ id }) => {
        const amount = debts.get(id);
        return amount === undefined
          ? []
          : [{ code: "open_balance", values: { amount } }];
      },
      ...patient,
    },
    { type: "clinic.visit", table: visit },
  ];
  const service = createPrivacyService(data, {
    subjects,
    tables: Object.values(T),
    searchIndex: {
      remove: ({ table, rowid }) => {
        if (table === "party_contact")
          db.prepare("DELETE FROM contact_fts WHERE rowid = ?").run(rowid);
      },
      put: ({ table, rowid }) => {
        if (table === "party_contact")
          db.prepare(
            "INSERT INTO contact_fts (rowid, search) SELECT rowid, search FROM party_contact WHERE rowid = ?"
          ).run(rowid);
      },
    },
    ...options,
  });

  const addPatient = (name: string, more: Row = {}): string => {
    const { id } = stores.contact.insert({
      name,
      phone: "05321234567",
      ...more,
    }) as { id: string };
    db.prepare(
      "INSERT INTO contact_fts (rowid, search) SELECT rowid, search FROM party_contact WHERE id = ?"
    ).run(id);
    return id;
  };
  const insert = (table: Exclude<keyof typeof T, "contact">, row: Row) =>
    (stores[table].insert(row) as { id: string }).id;

  return {
    db,
    data,
    service,
    stores,
    debts,
    addPatient,
    insert,
    /** A patient with one of everything. */
    addFullPatient: (name = "Zeynep Karadağ") => {
      const id = addPatient(name);
      insert("address", { contact_id: id, line: `${name} Bahçe Sokak` });
      const visitId = insert("visit", {
        contact_id: id,
        visited_on: "2020-05-10",
        finding: `${name} bel fıtığı`,
      });
      const invoiceId = insert("invoice", {
        contact_id: id,
        number: "A-1",
        issued_on: "2026-05-10",
      });
      const documentId = insert("document", { title: `${name} röntgen` });
      insert("link", {
        document_id: documentId,
        owner_type: "party.contact",
        owner_id: id,
      });
      return { id, visitId, invoiceId, documentId };
    },
    merge: (fromId: string, toId: string) =>
      mergeRecords(data, { table: contact, fromId, toId, references: [] }),
    /** Moves the clock to 10:00 in Istanbul on a day, never back. */
    setDay: (day: string): void => {
      now = Math.max(now, Date.parse(`${day}T07:00:00.000Z`));
    },
    count: (table: string, where = "1 = 1"): number =>
      (
        db
          .prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE ${where}`)
          .get() as { n: number }
      ).n,
    search: (word: string): number =>
      db
        .prepare("SELECT rowid FROM contact_fts WHERE contact_fts MATCH ?")
        .all(searchText(word)).length,
  };
};

type Clinic = ReturnType<typeof setup>;

/** The refusal `work` throws, as a screen reads it. */
const refusal = (work: () => unknown) => {
  try {
    work();
  } catch (error) {
    if (!isPrivacyError(error)) throw error;
    return {
      code: error.code,
      message: error.message,
      reason: error.details.reason as PrivacyRefusal,
      fields: Object.fromEntries(
        error.fields.map(({ field, message }) => [field, message])
      ),
    };
  }
  throw new Error("nothing was refused");
};

const uuid = (n: number): string =>
  `0193a3c4-7e21-7a3b-9c4d-${String(n).padStart(12, "0")}`;

export { NOW, refusal, setup, T, uuid };
export type { Clinic };
