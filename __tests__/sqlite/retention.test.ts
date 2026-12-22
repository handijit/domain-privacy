import { expect, test } from "vitest";

import type { PrivacyEvent, RetentionInput } from "../../lib/index";
import { createPrivacyService } from "../../lib/sqlite";

import { refusal, setup, T } from "../support/clinic";

const RULE: RetentionInput = {
  subject: "party.contact",
  anchor: "last_visit",
  period: 5,
  unit: "year",
  method: "delete",
  legalBasis: "Kurum politikası",
};

test("a rule is set, changed with its version, removed and set again", () => {
  const events: PrivacyEvent[] = [];
  const { service } = setup({ options: { onEvent: (e) => events.push(e) } });
  const { retention } = service;
  expect(retention.get("party.contact")).toBeNull();
  const rule = retention.save(RULE);
  expect(rule).toMatchObject({
    version: 1,
    countFrom: "anchor",
    active: true,
    note: null,
  });
  const changed = retention.save({ ...RULE, period: 10, version: 1 });
  expect(changed).toMatchObject({ id: rule.id, version: 2, period: 10 });
  for (const version of [1, undefined])
    expect(() =>
      retention.save({ ...RULE, ...(version && { version }) })
    ).toThrow(expect.objectContaining({ code: "VERSION_CONFLICT" }));
  expect(retention.remove("party.contact", 2).period).toBe(10);
  expect(retention.list()).toEqual([]);
  expect(refusal(() => retention.remove("party.contact", 3)).reason).toBe(
    "ruleNotFound"
  );
  expect(retention.save(RULE)).toMatchObject({ id: rule.id, period: 5 });
  expect(retention.list()).toHaveLength(1);
  expect(events.map(({ type }) => type)).toEqual([
    "privacy.retention.saved",
    "privacy.retention.saved",
    "privacy.retention.removed",
    "privacy.retention.saved",
  ]);
});

test("a wrong rule names its fields", () => {
  const { service } = setup();
  const { save } = service.retention;
  expect(
    Object.keys(
      refusal(() =>
        save({
          subject: "x",
          unit: "week",
          period: 0,
          method: "burn",
          active: "evet",
        } as never)
      ).fields
    ).sort()
  ).toEqual(["active", "legalBasis", "method", "period", "subject", "unit"]);
  expect(
    refusal(() => save({ ...RULE, anchor: "name" })).fields
  ).toHaveProperty("anchor");
  expect(refusal(() => save({ ...RULE, anchor: "yok" })).fields).toHaveProperty(
    "anchor"
  );
  expect(
    refusal(() =>
      save({
        ...RULE,
        subject: "clinic.visit",
        anchor: "visited_on",
        method: "anonymize",
      })
    ).fields
  ).toEqual({ method: "Bu kayıt türü anonimleştirilemez; silmeyi seçin." });
});

test("the due list: oldest first, by day or instant, previewed and cut", () => {
  const { service, addPatient, insert, merge } = setup();
  const { retention, disposal } = service;
  const [a, b, c, d] = ["A", "B", "C", "D"].map((name) => addPatient(name)) as [
    string,
    string,
    string,
    string,
  ];
  addPatient("Never came");
  for (const [contact_id, visited_on] of [
    [a, "2021-12-22"],
    [b, "2021-12-23"],
    [c, "2019-01-01"],
    [d, "2021-12-22"],
  ] as const)
    insert("visit", { contact_id, visited_on, finding: "x" });
  expect(disposal.due()).toEqual({ items: [], more: false });
  const rule = retention.save({ ...RULE, method: "anonymize" });
  expect(disposal.due().items).toEqual([
    {
      subject: "party.contact",
      id: c,
      ruleId: rule.id,
      method: "anonymize",
      anchor: "2019-01-01",
      dueOn: "2024-01-01",
    },
    ...[a, d].map((id) => expect.objectContaining({ id, dueOn: "2026-12-22" })),
  ]);
  expect(disposal.due({ limit: 1 })).toMatchObject({
    items: [{ id: c }],
    more: true,
  });
  expect(disposal.due({ on: "2026-12-23" }).items).toHaveLength(4);
  expect(disposal.due({ subject: "clinic.visit" }).items).toEqual([]);
  merge(c, a);
  expect(disposal.due().items.map(({ id }) => id)).toEqual([a, d]);
  // An instant column is read as the company's day.
  retention.save({
    ...RULE,
    subject: "clinic.visit",
    anchor: "created_at",
    period: 1,
    unit: "day",
  });
  expect(disposal.due({ subject: "clinic.visit" }).items).toEqual([]);
  expect(
    disposal.due({ subject: "clinic.visit", on: "2026-12-23" }).items[0]
  ).toMatchObject({ anchor: "2026-12-22", dueOn: "2026-12-23" });
  expect(
    Object.keys(
      refusal(() => disposal.due({ subject: "x", on: "y", limit: 0 })).fields
    )
  ).toEqual(["subject", "on", "limit"]);
  expect(
    disposal.due({ on: "2026-12-23" }).items.map(({ dueOn }) => dueOn)
  ).toEqual([
    "2026-12-22",
    "2026-12-22",
    ...Array<string>(5).fill("2026-12-23"),
  ]);
  expect(
    disposal.due({ on: "2027-01-01", limit: 3 }).items.map(({ id }) => id)
  ).toEqual(
    disposal
      .due({ on: "2026-12-23" })
      .items.slice(0, 3)
      .map(({ id }) => id)
  );
  // Records of two kinds are one list, oldest first.
  retention.save({
    ...RULE,
    subject: "clinic.visit",
    anchor: "visited_on",
    period: 1,
    version: 1,
  });
  const days = disposal.due().items.map(({ dueOn }) => dueOn);
  expect(days[0]).toBe("2020-01-01");
  expect(days).toEqual([...days].sort());
  retention.save({ ...RULE, active: false, version: 1 });
  expect(disposal.due({ subject: "party.contact" }).items).toEqual([]);
});

test("the program's own mistakes are told when the service is made", () => {
  const { data } = setup();
  const make =
    (...subjects: { type: string; table: typeof T.contact }[]) =>
    () =>
      createPrivacyService(data, { subjects });
  const contact = { type: "party.contact", table: T.contact };
  expect(make({ ...contact, type: "contact" })).toThrow("subject type");
  expect(make(contact, contact)).toThrow("subject type");
  expect(
    make({ ...contact, table: { ...T.contact, commonColumns: false } })
  ).toThrow("common columns");
  for (const periodicIntervalMonths of [0, 7, 1.5])
    expect(() =>
      createPrivacyService(data, { periodicIntervalMonths })
    ).toThrow("1 to 6");
  expect(createPrivacyService(data).disposal.runs()).toEqual([]);
});
