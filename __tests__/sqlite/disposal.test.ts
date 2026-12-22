import { defineTable } from "@handijitcom/data";
import {
  createUndoStack,
  packJournal,
  purgeRecord,
} from "@handijitcom/data/sqlite";
import { describe, expect, test, vi } from "vitest";

import type {
  DisposalGroup,
  DisposalSubject,
  PrivacyEvent,
  PurgeReport,
  RetentionInput,
} from "../../lib/index";
import { LIMITS } from "../../lib/index";
import { createPrivacyService, PRIVACY_TABLES } from "../../lib/sqlite";
import { findText } from "../../lib/testing";

import { refusal, setup, T, uuid } from "../support/clinic";
import type { Clinic } from "../support/clinic";

const SUBJECT = "party.contact";
const RULE: RetentionInput = {
  subject: SUBJECT,
  anchor: "last_visit",
  period: 5,
  unit: "year",
  method: "delete",
  legalBasis: "Kurum politikası",
};
const TRACES = ["Zeynep", "zeynep", "05321234567", "Bahçe", "fıtığı"];

const ask = (id: string, method?: "delete" | "anonymize") =>
  ({
    reason: "request",
    items: [{ subject: SUBJECT, id, ...(method && { method }) }],
  }) as const;

const consentOf = (clinic: Clinic, contactId: string, more = {}) => {
  const { notices, consents } = clinic.service;
  const { revision } = notices.publish("Foto rızası", {
    code: "photo",
    kind: "consent",
  });
  return consents.record({
    contactId,
    revisionId: revision.id,
    channel: "signature",
    ...more,
  });
};

const codes = (clinic: Clinic, id: string) =>
  clinic.service.disposal
    .plan({ subject: SUBJECT, id })
    .holds.map(({ code }) => code);

describe("destroying a person", () => {
  test("everything that is theirs goes; the invoice stays without them", async () => {
    const afterPurge = vi.fn<(report: PurgeReport) => void>();
    const events: PrivacyEvent[] = [];
    const clinic = setup({
      options: { afterPurge, onEvent: (event) => events.push(event) },
    });
    const { service, db, count, search, data } = clinic;
    const { id, visitId, invoiceId } = clinic.addFullPatient();
    const child = clinic.addPatient("Çocuk", {
      guardian_id: id,
      phone: null,
    });
    consentOf(clinic, id, { note: "Zeynep imzaladı" });
    consentOf(clinic, child, {
      givenBy: { contactId: id, name: "Zeynep Karadağ", relation: "anne" },
    });
    clinic.stores.contact.update(id, 1, { phone: "05329999999" });

    const plan = service.disposal.plan({ subject: SUBJECT, id });
    expect(plan).toMatchObject({
      outcome: "ready",
      holds: [],
      method: "delete",
    });
    expect(plan.groups).toContainEqual({
      table: "sales_invoice",
      action: "detach",
      rows: 1,
      basis: "VUK 253",
      until: "2032-01-01",
    });
    expect(count("party_contact")).toBe(2);

    const run = await service.disposal.execute(ask(id));
    expect(run.finishedAt).not.toBeNull();
    expect(run.items).toEqual([
      {
        subject: SUBJECT,
        id,
        method: "delete",
        ruleId: null,
        outcome: "done",
        causes: [],
        groups: plan.groups,
        settledAt: expect.any(String) as string,
      },
    ]);
    expect(findText(db, ...TRACES, "05329999999")).toEqual([]);
    expect(search("Zeynep")).toBe(0);
    expect(search("Çocuk")).toBe(1);
    expect(
      ["party_address", "clinic_visit", "attachment_document"].map((table) =>
        count(table)
      )
    ).toEqual([0, 0, 0]);
    expect(clinic.stores.visit.get(visitId, { deleted: true })).toBeUndefined();
    expect(clinic.stores.invoice.get(invoiceId)).toMatchObject({
      contact_id: null,
      number: "A-1",
      version: 2,
    });
    expect(clinic.stores.contact.get(child)?.guardian_id).toBeNull();
    // The relative's name leaves the child's consent, which itself stands.
    expect(service.consents.state(child, "photo")).toMatchObject({
      valid: true,
      latest: { givenBy: { contactId: null, name: null, relation: "anne" } },
    });
    expect(service.consents.history(id)).toEqual([]);
    expect(data.journal.verify().ok).toBe(true);
    expect(afterPurge.mock.calls).toEqual([
      [
        {
          runId: run.id,
          records: [{ subject: SUBJECT, id, method: "delete" }],
        },
      ],
    ]);
    expect(events.at(-1)).toEqual({ type: "privacy.disposal.finished", run });
  });

  test("the file itself no longer holds a word of them", async () => {
    const { mkdtempSync, readFileSync, readdirSync, rmSync } =
      await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const folder = mkdtempSync(join(tmpdir(), "privacy-"));
    try {
      const clinic = setup({ path: join(folder, "data.db") });
      clinic.addPatient("İlk hasta");
      const { id } = clinic.addFullPatient();
      consentOf(clinic, id, { note: "Zeynep imzaladı" });
      for (let i = 0; i < 50; i += 1) clinic.addPatient(`Hasta ${String(i)}`);
      const held = () =>
        readdirSync(folder)
          .map((name) => readFileSync(join(folder, name)).toString("latin1"))
          .some((bytes) => /zeynep|karada/i.test(bytes));
      expect(held()).toBe(true);
      await clinic.service.disposal.execute(ask(id));
      expect(held()).toBe(false);
      // The program's index is keyed by rowid, which the rewritten file keeps.
      const indexed = clinic.db
        .prepare(
          "SELECT COUNT(*) AS n FROM party_contact c JOIN contact_fts f ON f.rowid = c.rowid AND f.search = c.search"
        )
        .get();
      expect(indexed).toEqual({ n: 51 });
      clinic.db.close();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("anonymised, the card stays without the person and is found by no old word", async () => {
    const clinic = setup({
      patient: {
        records: ({ id }) => [
          {
            table: T.address,
            ids: clinic.db
              .prepare("SELECT id FROM party_address WHERE contact_id = ?")
              .all(id)
              .map((row) => row.id as string),
            action: "delete",
          },
          {
            table: T.visit,
            ids: clinic.db
              .prepare("SELECT id FROM clinic_visit WHERE contact_id = ?")
              .all(id)
              .map((row) => row.id as string),
            action: "anonymize",
            values: { finding: "—" },
          },
          {
            table: T.invoice,
            ids: clinic.db
              .prepare("SELECT id FROM sales_invoice WHERE contact_id = ?")
              .all(id)
              .map((row) => row.id as string),
            action: "keep",
          },
        ],
      },
    });
    const { service, stores, search } = clinic;
    const id = clinic.addPatient("Zeynep Karadağ");
    clinic.insert("address", { contact_id: id, line: "Bahçe Sokak" });
    clinic.insert("visit", {
      contact_id: id,
      visited_on: "2020-01-01",
      finding: "bel fıtığı",
    });
    clinic.insert("invoice", {
      contact_id: id,
      number: "A-2",
      issued_on: "2026-01-01",
    });
    const run = await service.disposal.execute(ask(id, "anonymize"));
    expect(run.items[0]).toMatchObject({ outcome: "done" });
    expect(stores.contact.get(id)).toMatchObject({
      name: "Anonim",
      phone: null,
      search: "anonim",
      version: 2,
    });
    expect(findText(clinic.db, ...TRACES)).toEqual([]);
    expect([search("zeynep"), search("anonim")]).toEqual([0, 1]);
    // A form opened before cannot bring the old values back.
    expect(() => stores.contact.update(id, 1, { name: "Zeynep" })).toThrow(
      expect.objectContaining({ code: "VERSION_CONFLICT" })
    );
    const again = await service.disposal.execute(ask(id, "anonymize"));
    expect(again.items[0]?.outcome).toBe("already");
    // Written again since, the card holds someone anew.
    stores.contact.update(id, 2, { name: "Zeynep" });
    expect(
      service.disposal.plan({ subject: SUBJECT, id, method: "anonymize" })
        .outcome
    ).toBe("ready");
  });

  test("merged cards go together", async () => {
    const clinic = setup();
    const [a, b, c] = [1, 2, 3].map(() => clinic.addPatient("Zeynep")) as [
      string,
      string,
      string,
    ];
    clinic.insert("address", { contact_id: a, line: "Bahçe" });
    clinic.merge(a, b);
    clinic.merge(b, c);
    clinic.debts.set(a, "10,00 TL");
    expect(codes(clinic, a)).toEqual(["open_balance"]);
    clinic.debts.clear();
    expect(
      refusal(() =>
        clinic.service.disposal.start({
          reason: "request",
          items: [
            { subject: SUBJECT, id: a },
            { subject: SUBJECT, id: c },
          ],
        })
      ).fields
    ).toEqual({ "items.1.id": "Bu kayıt listede iki kez var." });
    const run = await clinic.service.disposal.execute(ask(a));
    expect(run.items[0]).toMatchObject({ id: c, outcome: "done" });
    expect(clinic.count("party_contact")).toBe(0);
    expect(findText(clinic.db, ...TRACES)).toEqual([]);
  });

  test("no undo brings a destroyed person back", async () => {
    const clinic = setup();
    const { data, service, stores } = clinic;
    const undo = createUndoStack(data, {
      tables: [...Object.values(T), ...Object.values(PRIVACY_TABLES)],
    });
    const { id, invoiceId } = clinic.addFullPatient();
    undo.track("Kart düzenlendi", () =>
      stores.contact.update(id, 1, { name: "Zeynep K." })
    );
    undo.track("Fatura düzenlendi", () =>
      stores.invoice.update(invoiceId, 1, { number: "A-9" })
    );
    const runId = service.disposal.start(ask(id));
    await service.disposal.resume(runId);
    for (let i = 0; i < 2; i += 1) {
      try {
        undo.undo();
      } catch (error) {
        expect(error).toMatchObject({
          code: expect.stringMatching(
            /UNDO_NOT_POSSIBLE|VERSION_CONFLICT|CONFLICT/
          ) as string,
        });
      }
    }
    expect(clinic.count("party_contact")).toBe(0);
    expect(stores.invoice.get(invoiceId)?.contact_id).toBeNull();
    expect(findText(clinic.db, ...TRACES)).toEqual([]);
  });
});

describe("what holds a record back", () => {
  test("an open balance, with its amount", async () => {
    const clinic = setup();
    const { id } = clinic.addFullPatient();
    clinic.debts.set(id, "1.250,00 TL");
    const plan = clinic.service.disposal.plan({ subject: SUBJECT, id });
    expect(plan).toMatchObject({
      outcome: "blocked",
      holds: [
        {
          code: "open_balance",
          message:
            "Hesabında 1.250,00 TL açık bakiye var; hesap kapanmadan imha edilemez.",
          until: null,
        },
      ],
    });
    const run = await clinic.service.disposal.execute(ask(id));
    // The record keeps the code, never the sentence.
    expect(run.items[0]).toMatchObject({
      outcome: "blocked",
      causes: [{ code: "open_balance", until: null }],
      groups: [],
    });
    expect(run.finishedAt).not.toBeNull();
    expect(findText(clinic.db, "1.250,00")).toEqual([]);
    expect(clinic.count("clinic_visit")).toBe(1);
  });

  test("a legal period the engine reports holds until its day", () => {
    const holds: DisposalSubject["holds"] = () => [
      {
        code: "legal_retention",
        until: "2027-01-01",
        values: { basis: "VUK 253" },
      },
      { code: "lawsuit", message: "Süren bir davası var." },
    ];
    const clinic = setup({ patient: { holds } });
    const id = clinic.addPatient("Zeynep");
    const plan = () => clinic.service.disposal.plan({ subject: SUBJECT, id });
    expect(plan().holds).toEqual([
      {
        code: "legal_retention",
        message:
          "Saklanması zorunlu kaydı var; 01.01.2027 tarihinden önce imha edilemez (dayanak: VUK 253).",
        until: "2027-01-01",
      },
      { code: "lawsuit", message: "Süren bir davası var.", until: null },
    ]);
    clinic.setDay("2027-01-01");
    expect(plan().holds.map(({ code }) => code)).toEqual(["lawsuit"]);
  });

  test("a code of the engine's own without a sentence is its mistake", () => {
    const clinic = setup({ patient: { holds: () => [{ code: "toString" }] } });
    const id = clinic.addPatient("Zeynep");
    expect(() => codes(clinic, id)).toThrow("needs a message");
  });

  test("the user's rule: not before its period ends, for a request either", () => {
    const clinic = setup();
    const { id } = clinic.addFullPatient();
    const plan = (reason: "retention" | "request", target = id) =>
      clinic.service.disposal
        .plan({ subject: SUBJECT, id: target, reason })
        .holds.map(({ code, until }) => [code, until]);
    expect(plan("retention")).toEqual([["no_rule", null]]);
    const { version } = clinic.service.retention.save({ ...RULE, period: 7 });
    expect(plan("retention")).toEqual([["not_due", "2027-05-10"]]);
    expect(plan("request")).toEqual([["not_due", "2027-05-10"]]);
    // Someone who never came: the period never ran, so only a request reaches them.
    const never = clinic.addPatient("Hiç gelmedi");
    expect(plan("retention", never)).toEqual([["no_rule", null]]);
    expect(plan("request", never)).toEqual([]);
    clinic.service.retention.save({ ...RULE, version });
    expect(plan("retention")).toEqual([]);
  });

  test("a visit's own rule holds the patient it would go with", () => {
    const clinic = setup();
    const { id } = clinic.addFullPatient();
    clinic.service.retention.save({
      ...RULE,
      subject: "clinic.visit",
      anchor: "visited_on",
      period: 20,
      legalBasis: "Muayene kayıtları politikası",
    });
    expect(
      clinic.service.disposal.plan({ subject: SUBJECT, id }).holds
    ).toEqual([
      {
        code: "legal_retention",
        until: "2040-05-10",
        message: expect.stringContaining(
          "Muayene kayıtları politikası"
        ) as string,
      },
    ]);
  });

  test("a row nobody claimed stops it: foreign keys, plain and polymorphic references", () => {
    const clinic = setup({
      patient: { records: () => [] },
      options: { tableNames: { clinic_visit: "muayene" } },
    });
    const { id } = clinic.addFullPatient();
    clinic.addPatient("Çocuk", { guardian_id: id });
    const { holds } = clinic.service.disposal.plan({ subject: SUBJECT, id });
    expect(holds).toEqual([
      {
        code: "unclaimed",
        until: null,
        message: expect.stringMatching(/\d+ muayene/) as string,
        tables: expect.arrayContaining([
          "party_address",
          "clinic_visit",
          "party_contact",
          "sales_invoice",
          "attachment_link",
        ]) as string[],
      },
    ]);
    // The rest are counted together; no table is named to the user.
    expect(holds[0]?.message).toMatch(/\d+ kayıt/);
    expect(holds[0]?.message).not.toMatch(/_/);
  });

  test("a reason a person can act on is said without the rows it leaves behind", () => {
    const clinic = setup({
      patient: {
        records: () => [],
        holds: () => [{ code: "open_balance", values: { amount: "5 TL" } }],
      },
    });
    const { id } = clinic.addFullPatient();
    expect(codes(clinic, id)).toEqual(["open_balance"]);
  });

  test("a row kept although SQLite holds it to the deleted card stops it", () => {
    const clinic = setup({
      patient: {
        records: ({ id }) => [
          {
            table: T.visit,
            ids: clinic.db
              .prepare("SELECT id FROM clinic_visit WHERE contact_id = ?")
              .all(id)
              .map((row) => row.id as string),
            action: "keep",
            basis: "dosya",
          },
        ],
      },
    });
    const id = clinic.addPatient("Zeynep");
    clinic.insert("visit", {
      contact_id: id,
      visited_on: "2020-01-01",
      finding: "x",
    });
    expect(codes(clinic, id)).toEqual(["unclaimed"]);
    expect(
      clinic.service.disposal.plan({
        subject: SUBJECT,
        id,
        method: "anonymize",
      }).outcome
    ).toBe("ready");
  });
});

describe("a run", () => {
  test("cut short, it goes on from where it stopped, in a new process too", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const folder = mkdtempSync(join(tmpdir(), "privacy-"));
    try {
      const path = join(folder, "data.db");
      const first = setup({ path });
      const a = first.addPatient("Zeynep A");
      const b = first.addPatient("Zeynep B");
      first.service.disposal.start({
        reason: "request",
        items: [
          { subject: SUBJECT, id: a },
          { subject: SUBJECT, id: b },
        ],
      });
      // The program closes before anything is destroyed.
      first.db.close();
      const second = setup({ path });
      expect(second.count("party_contact")).toBe(2);
      expect(second.service.disposal.status().unfinished).toBe(1);
      const [run] = await second.service.disposal.resumeAll();
      expect(run?.items.map(({ outcome }) => outcome)).toEqual([
        "done",
        "done",
      ]);
      expect(second.count("party_contact")).toBe(0);
      expect(await second.service.disposal.resumeAll()).toEqual([]);
      second.db.close();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("a record that fails is left whole and waits; the others go", async () => {
    let broken = true;
    const clinic = setup({
      patient: {
        records: ({ id }): DisposalGroup[] => [
          {
            table: T.address,
            ids: clinic.db
              .prepare("SELECT id FROM party_address WHERE contact_id = ?")
              .all(id)
              .map((row) => row.id as string),
            action: "owner",
            dispose: (addressId) => {
              if (broken) throw new Error("disk full");
              clinic.db
                .prepare("DELETE FROM party_address WHERE id = ?")
                .run(addressId);
              clinic.data.journal.redact("party_address", addressId);
            },
          },
        ],
      },
    });
    const { disposal } = clinic.service;
    const a = clinic.addPatient("Zeynep");
    clinic.insert("address", { contact_id: a, line: "Bahçe" });
    const b = clinic.addPatient("Ali");
    const runId = disposal.start({
      reason: "request",
      items: [
        { subject: SUBJECT, id: a },
        { subject: SUBJECT, id: b },
      ],
    });
    await expect(disposal.resume(runId)).rejects.toThrow("disk full");
    expect(disposal.get(runId)).toMatchObject({
      finishedAt: null,
      items: [{ outcome: null, settledAt: null }, { outcome: "done" }],
    });
    expect(disposal.runs()[0]?.counts).toEqual({
      done: 1,
      blocked: 0,
      already: 0,
      missing: 0,
      pending: 1,
    });
    expect(clinic.stores.contact.get(a)?.name).toBe("Zeynep");
    expect(clinic.search("zeynep")).toBe(1);
    broken = false;
    expect((await disposal.resume(runId)).finishedAt).not.toBeNull();
    expect(findText(clinic.db, ...TRACES)).toEqual([]);
  });

  test("it is not finished until afterPurge is, which is called again", async () => {
    const reports: PurgeReport[] = [];
    let offline = true;
    const clinic = setup({
      options: {
        afterPurge: (report) => {
          reports.push(report);
          return offline
            ? Promise.reject(new Error("copy failed"))
            : Promise.resolve();
        },
      },
    });
    const { disposal } = clinic.service;
    const id = clinic.addPatient("Zeynep");
    const runId = disposal.start(ask(id));
    await expect(disposal.resume(runId)).rejects.toThrow("copy failed");
    expect(clinic.count("party_contact")).toBe(0);
    expect(disposal.get(runId)?.finishedAt).toBeNull();
    offline = false;
    const [once, same] = await Promise.all([
      disposal.resume(runId),
      disposal.resume(runId),
    ]);
    expect(once).toBe(same);
    expect(await disposal.resume(runId)).toEqual(once);
    expect(reports).toEqual([reports[0], reports[0]]);
  });

  test("twice, or for nobody, destroys nothing and calls nothing", async () => {
    const afterPurge = vi.fn();
    const clinic = setup({ options: { afterPurge } });
    const { disposal } = clinic.service;
    const { id } = clinic.addFullPatient();
    await disposal.execute(ask(id));
    const again = await disposal.execute({
      reason: "request",
      items: [
        { subject: SUBJECT, id },
        { subject: SUBJECT, id: uuid(9) },
      ],
    });
    expect(again.items.map(({ outcome }) => outcome)).toEqual([
      "already",
      "missing",
    ]);
    expect(afterPurge).toHaveBeenCalledTimes(1);
  });

  test("another reader of the file keeps it open until the traces are gone", async () => {
    const { mkdtempSync, rmSync } = await import("node:fs");
    const { tmpdir } = await import("node:os");
    const { join } = await import("node:path");
    const { DatabaseSync } = await import("node:sqlite");
    const folder = mkdtempSync(join(tmpdir(), "privacy-"));
    try {
      const path = join(folder, "data.db");
      const clinic = setup({ path });
      const id = clinic.addPatient("Zeynep");
      const reader = new DatabaseSync(path);
      reader.exec("BEGIN; SELECT COUNT(*) FROM party_contact;");
      const runId = clinic.service.disposal.start(ask(id));
      await expect(clinic.service.disposal.resume(runId)).rejects.toMatchObject(
        { code: "BLOCKED", details: { reason: "cleanupBusy" } }
      );
      reader.close();
      expect(
        (await clinic.service.disposal.resume(runId)).finishedAt
      ).not.toBeNull();
      clinic.db.close();
    } finally {
      rmSync(folder, { recursive: true, force: true });
    }
  });

  test("wrong inputs name their fields", async () => {
    const clinic = setup();
    const { disposal } = clinic.service;
    const id = clinic.addPatient("Zeynep");
    expect(refusal(() => disposal.start(null as never)).fields).toEqual({
      items: "Bu alan zorunlu.",
      reason: "Listedeki seçeneklerden birini seçin.",
    });
    expect(
      Object.keys(
        refusal(() =>
          disposal.start({
            reason: "request",
            items: [
              { subject: "x", id },
              { subject: SUBJECT, id: "x" },
              { subject: SUBJECT, id, method: "burn" as never },
              { subject: "clinic.visit", id, method: "anonymize" },
            ],
          })
        ).fields
      )
    ).toEqual([
      "items.0.subject",
      "items.1.id",
      "items.2.method",
      "items.3.method",
    ]);
    expect(
      refusal(() =>
        disposal.start({
          reason: "request",
          items: Array.from({ length: LIMITS.items + 1 }, () => ({
            subject: SUBJECT,
            id,
          })),
        })
      ).fields.items
    ).toContain("10000");
    expect(
      Object.keys(refusal(() => disposal.runs({ limit: 0, offset: -1 })).fields)
    ).toEqual(["limit", "offset"]);
    expect(disposal.get(uuid(1))).toBeNull();
    await expect(disposal.resume(uuid(1))).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
  });

  test("a rule's method and id go into the record; the status tells what is late", async () => {
    const clinic = setup();
    const { disposal, retention } = clinic.service;
    expect(disposal.status()).toEqual({
      lastRunAt: null,
      nextDueBy: null,
      overdue: false,
      dueCount: 0,
      unfinished: 0,
    });
    const { id } = clinic.addFullPatient();
    const rule = retention.save({ ...RULE, method: "delete" });
    expect(disposal.status()).toMatchObject({ dueCount: 1, overdue: true });
    const run = await disposal.execute({
      reason: "retention",
      items: disposal.due().items.map(({ subject, id }) => ({ subject, id })),
    });
    expect(run.items[0]).toMatchObject({
      id,
      ruleId: rule.id,
      method: "delete",
      outcome: "done",
    });
    expect(disposal.status()).toEqual({
      lastRunAt: run.finishedAt,
      nextDueBy: "2027-03-22",
      overdue: false,
      dueCount: 0,
      unfinished: 0,
    });
    expect(disposal.runs({ limit: 1 })).toHaveLength(1);
  });

  test("a kind the program no longer declares waits", async () => {
    const clinic = setup();
    const id = clinic.addPatient("Zeynep");
    const runId = clinic.service.disposal.start(ask(id));
    clinic.db.exec(
      "UPDATE privacy_destruction_item SET subject_type = 'old.kind'"
    );
    await expect(clinic.service.disposal.resume(runId)).rejects.toThrow(
      "no longer declares old.kind"
    );
  });
});

describe("a record that is no person", () => {
  test("a visit goes alone; the patient and their consents stay", async () => {
    const clinic = setup();
    const { id, visitId } = clinic.addFullPatient();
    consentOf(clinic, id);
    const run = await clinic.service.disposal.execute({
      reason: "request",
      items: [{ subject: "clinic.visit", id: visitId }],
    });
    expect(run.items[0]?.groups).toEqual([
      {
        table: "clinic_visit",
        action: "delete",
        rows: 1,
        basis: null,
        until: null,
      },
    ]);
    expect(clinic.service.consents.has(id, "photo")).toBe(true);
    expect(clinic.count("party_contact")).toBe(1);
  });

  test("the longest of several visits' own periods holds the patient", () => {
    const clinic = setup();
    const id = clinic.addPatient("Zeynep");
    for (const visited_on of ["2020-01-01", "2024-02-02", "2022-03-03"])
      clinic.insert("visit", { contact_id: id, visited_on, finding: "x" });
    clinic.service.retention.save({
      ...RULE,
      subject: "clinic.visit",
      anchor: "visited_on",
      period: 10,
    });
    expect(
      clinic.service.disposal.plan({ subject: SUBJECT, id }).holds
    ).toMatchObject([{ code: "legal_retention", until: "2034-02-02" }]);
  });

  test("rows of a table with a key of its own go too", async () => {
    const draft = defineTable({
      name: "clinic_draft",
      prefix: "clinic_",
      class: "auxiliary",
      key: ["patient"],
      columns: {
        patient: { type: "id", references: "party_contact" },
        words: { type: "text", nullable: true },
      },
      description: "What was typed and not saved.",
    });
    for (const group of [
      { action: "delete" },
      { action: "anonymize", values: { words: null } },
      { action: "detach", values: { words: null }, basis: "VUK 253" },
    ] as const) {
      const clinic = setup({
        patient: {
          records: ({ id }) => [{ table: draft, ids: [id], ...group }],
        },
        options: { tables: [draft] },
      });
      clinic.db.exec(
        "CREATE TABLE clinic_draft (patient TEXT PRIMARY KEY, words TEXT)"
      );
      const id = clinic.addPatient("Zeynep");
      clinic.db
        .prepare("INSERT INTO clinic_draft VALUES (?, 'Zeynep')")
        .run(id);
      await clinic.service.disposal.execute(ask(id));
      expect(findText(clinic.db, ...TRACES)).toEqual([]);
      expect(clinic.count("clinic_draft")).toBe(
        group.action === "delete" ? 0 : 1
      );
    }
  });

  test("without the program's tables the foreign keys are still followed", () => {
    const clinic = setup({ patient: { records: () => [] } });
    const { id } = clinic.addFullPatient();
    const { disposal } = createPrivacyService(clinic.data, {
      subjects: [{ type: SUBJECT, table: T.contact }],
    });
    expect(
      disposal.plan({ subject: SUBJECT, id }).holds[0]?.tables
    ).toHaveLength(2);
  });
});

describe("the engine's mistakes stop the record, whole", () => {
  const failing = async (
    groups: (id: string, addressId: string) => DisposalGroup[],
    patient: Partial<DisposalSubject> = {},
    method: "delete" | "anonymize" = "delete"
  ) => {
    let addressId = "";
    const clinic = setup({
      patient: { records: ({ id }) => groups(id, addressId), ...patient },
    });
    const id = clinic.addPatient("Zeynep");
    addressId = clinic.insert("address", { contact_id: id, line: "Bahçe" });
    try {
      await clinic.service.disposal.execute(ask(id, method));
    } catch (error) {
      expect(clinic.stores.contact.get(id)?.name).toBe("Zeynep");
      expect(clinic.count("party_address")).toBe(1);
      return (error as Error).message;
    }
    throw new Error("nothing failed");
  };
  const address = (addressId: string) => ({
    table: T.address,
    ids: [addressId],
  });

  test("a row named twice", async () => {
    expect(
      await failing((_id, a) => [
        { ...address(a), action: "delete" },
        { ...address(a), action: "keep" },
      ])
    ).toContain("named twice");
  });

  test("an owner that leaves the row or its journal values", async () => {
    expect(
      await failing((_id, a) => [
        { ...address(a), action: "owner", dispose: () => undefined },
      ])
    ).toContain("left a row");
  });

  test("journal values data has packed count as left behind", async () => {
    const clinic = setup({
      patient: {
        records: ({ id }) => [
          {
            table: T.address,
            ids: clinic.db
              .prepare("SELECT id FROM party_address WHERE contact_id = ?")
              .all(id)
              .map((row) => row.id as string),
            action: "owner",
            dispose: (addressId, reason) => {
              if (isWhole)
                purgeRecord(clinic.data, {
                  table: T.address,
                  id: addressId,
                  reason,
                });
              else
                clinic.db
                  .prepare("DELETE FROM party_address WHERE id = ?")
                  .run(addressId);
            },
          },
        ],
      },
    });
    let isWhole = false;
    const id = clinic.addPatient("Zeynep");
    const addressId = clinic.insert("address", {
      contact_id: id,
      line: "Bahçe",
    });
    clinic.data.transaction(() => {
      for (let count = 0; count < 2000; count += 1)
        clinic.data.journal.event({
          type: "test.filler",
          table: "data_node",
          rowId: String(count),
        });
    });
    expect(
      packJournal(clinic.db, clinic.data.transaction, {
        before: "9999-01-01T00:00:00.000Z",
        limit: 1,
      })
    ).toBe(1000);
    const inJournal = () =>
      clinic.db
        .prepare("SELECT 1 FROM data_journal WHERE row_id = ?")
        .get(addressId);
    expect(inJournal()).toBeUndefined();
    await expect(
      clinic.service.disposal.execute(ask(id, "delete"))
    ).rejects.toThrow("left a row");
    isWhole = true;
    await clinic.service.disposal.execute(ask(id, "delete"));
    expect(clinic.count("party_address")).toBe(0);
    expect(
      clinic.data.journal
        .read({ table: "party_address", rowId: addressId })
        .filter(
          ({ op, changes }) => op !== "purge" && !("$redacted" in changes)
        )
    ).toEqual([]);
    expect(clinic.data.journal.verify().ok).toBe(true);
  });

  test("a row that appears meanwhile, or a key of several columns", async () => {
    expect(
      await failing((id, a) => [
        {
          ...address(a),
          action: "owner",
          dispose: () => {
            throw new Error(id);
          },
        },
      ])
    ).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      await failing((_id, a) => [
        {
          ids: [a],
          table: { ...T.address, key: ["id", "line"] },
          action: "delete",
        },
      ])
    ).toContain("several columns");
    const late = setup({
      patient: {
        records: ({ id: contactId }) => [
          {
            table: T.document,
            ids: late.db
              .prepare("SELECT id FROM attachment_document")
              .all()
              .map((row) => row.id as string),
            action: "owner",
            dispose: (documentId, reason) => {
              purgeRecord(late.data, {
                table: T.document,
                id: documentId,
                reason,
              });
              late.insert("invoice", {
                contact_id: contactId,
                number: "A-3",
                issued_on: "2026-01-01",
              });
            },
          },
        ],
      },
    });
    const patient = late.addPatient("Zeynep");
    late.insert("document", { title: "x" });
    await expect(late.service.disposal.execute(ask(patient))).rejects.toThrow(
      "sales_invoice still points"
    );
    expect(late.count("sales_invoice")).toBe(0);
  });

  test("replacement values that keep the person or cannot be stored", async () => {
    const values = (value: Record<string, string | null>) =>
      failing(
        (_id, a) => [{ ...address(a), action: "delete" }],
        { anonymize: () => value },
        "anonymize"
      );
    expect(await values({})).toContain("no column");
    expect(await values({ surname: "x" })).toContain("no column surname");
    expect(await values({ name: null })).toContain("cannot be empty");
    expect(
      await failing(
        (_id, a) => [{ ...address(a), action: "delete" }],
        {
          table: {
            ...T.contact,
            columns: { ...T.contact.columns, name_key: { type: "text" } },
          },
          anonymize: () => ({ name: "Anonim" }),
        },
        "anonymize"
      )
    ).toContain("name_key would keep");
  });
});
