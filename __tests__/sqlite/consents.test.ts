import { describe, expect, test } from "vitest";

import { LIMITS } from "../../lib/index";
import type { PrivacyEvent } from "../../lib/index";
import type { PrivacyServiceOptions } from "../../lib/sqlite";

import { refusal, setup, uuid } from "../support/clinic";

const [ALI, AYSE, ANNE] = [uuid(1), uuid(2), uuid(3)] as [
  string,
  string,
  string,
];

const opened = (options: PrivacyServiceOptions = {}) => {
  const clinic = setup({ options });
  const { notices, consents } = clinic.service;
  const kvkk = notices.publish("Aydınlatma").revision;
  const photo = notices.publish("Foto rızası", {
    code: "photo",
    kind: "consent",
  }).revision;
  const give = (contactId = ALI, more = {}) =>
    consents.record({
      contactId,
      revisionId: photo.id,
      channel: "signature",
      ...more,
    });
  return { ...clinic, notices, consents, kvkk, photo, give };
};

describe("a decision", () => {
  test("a notice is acknowledged, a consent given, withdrawn and given again", () => {
    const events: PrivacyEvent[] = [];
    const { consents, kvkk, give } = opened({ onEvent: (e) => events.push(e) });
    expect(consents.state(ALI, "photo")).toMatchObject({
      latest: null,
      valid: false,
      current: false,
    });
    const told = consents.record({
      contactId: ALI,
      revisionId: kvkk.id,
      channel: "paper",
      evidenceHash: "a".repeat(64),
      note: "Dosyada",
    });
    expect(told).toMatchObject({
      decision: "acknowledged",
      code: "kvkk",
      givenBy: null,
      evidenceHash: "a".repeat(64),
      note: "Dosyada",
    });
    expect(give().decision).toBe("given");
    expect(consents.has(ALI, "photo", { current: true })).toBe(true);
    const gone = consents.withdraw({
      contactId: ALI,
      notice: "photo",
      channel: "verbal",
    });
    expect(gone).toMatchObject({ decision: "withdrawn", revision: 1 });
    expect(consents.has(ALI, "photo")).toBe(false);
    expect(
      refusal(() =>
        consents.withdraw({
          contactId: ALI,
          notice: "photo",
          channel: "verbal",
        })
      )
    ).toMatchObject({ code: "WRONG_STATUS", reason: "notGiven" });
    give();
    expect(consents.has(ALI, "photo")).toBe(true);
    expect(
      consents.history(ALI, "photo").map(({ decision }) => decision)
    ).toEqual(["given", "withdrawn", "given"]);
    expect(consents.history(ALI)).toHaveLength(4);
    expect(consents.history(ALI, "yok")).toEqual([]);
    expect(
      consents.states(ALI).map(({ code, valid }) => [code, valid])
    ).toEqual([
      ["kvkk", true],
      ["photo", true],
    ]);
    expect(events.at(-1)).toMatchObject({
      type: "privacy.consent.recorded",
      consent: { decision: "given" },
    });
  });

  test("a new wording asks again; a consent on the coming one needs no second answer", () => {
    const { consents, notices, give } = opened();
    give();
    const next = notices.publish("Foto rızası 2", {
      code: "photo",
      effectiveOn: "2027-01-01",
    }).revision;
    expect(consents.state(ALI, "photo")).toMatchObject({
      valid: true,
      current: true,
    });
    give(AYSE, { revisionId: next.id });
    expect(consents.has(AYSE, "photo", { current: true })).toBe(true);
    notices.publish("Foto rızası 3", {
      code: "photo",
      effectiveOn: "2027-01-01",
    });
    expect(consents.has(ALI, "photo", { current: true })).toBe(true);
  });

  test("before the first wording is in force an answer on it is current", () => {
    const { consents, notices } = opened();
    const { revision } = notices.publish("Sonra", {
      code: "later",
      effectiveOn: "2027-01-01",
    });
    consents.record({
      contactId: ALI,
      revisionId: revision.id,
      channel: "paper",
    });
    expect(consents.has(ALI, "later", { current: true })).toBe(true);
    expect(consents.latest({ current: true }).total).toBe(1);
  });

  test("once the new wording is in force the old consent stands but is not current", () => {
    const { consents, notices, give } = opened();
    give();
    notices.publish("Foto rızası 2", { code: "photo" });
    expect(consents.state(ALI, "photo")).toMatchObject({
      valid: true,
      current: false,
    });
    expect(consents.has(ALI, "photo", { current: true })).toBe(false);
    expect(
      consents.filter("photo", [ALI, AYSE, ALI], { current: true })
    ).toEqual({ allowed: [], denied: [ALI, AYSE] });
    expect(consents.filter("photo", [ALI, AYSE])).toEqual({
      allowed: [ALI],
      denied: [AYSE],
    });
    expect(consents.latest({ notice: "photo", current: false }).total).toBe(1);
    expect(consents.latest({ current: true }).items).toEqual([]);
  });

  test("a bare day follows what is recorded that day; the past keeps its order", () => {
    const { consents, give } = opened();
    expect(give(ALI, { at: "2026-12-01" }).decidedAt).toBe(
      "2026-11-30T21:00:00.000Z"
    );
    expect(give(ALI, { at: "2026-12-05T09:00:00.000Z" }).decidedAt).toBe(
      "2026-12-05T09:00:00.000Z"
    );
    const gone = consents.withdraw({
      contactId: ALI,
      notice: "photo",
      channel: "paper",
      at: "2026-12-05",
    });
    expect(gone.decidedAt).toBe("2026-12-05T09:00:00.000Z");
    expect(consents.has(ALI, "photo")).toBe(false);
    expect(give(ALI, { at: "2026-12-22" }).decidedAt).toMatch(/^2026-12-22T07/);
    expect(
      refusal(() =>
        consents.withdraw({
          contactId: ALI,
          notice: "photo",
          channel: "paper",
          at: "2026-12-10",
        })
      ).fields
    ).toEqual({
      at: "Geri çekme tarihi rızanın verildiği tarihten önce olamaz.",
    });
  });

  test("wrong inputs name their fields", () => {
    const { consents, kvkk, photo, give } = opened();
    expect(
      refusal(() =>
        consents.record({
          contactId: "x",
          revisionId: photo.id,
          channel: "fax" as never,
          decision: "evet" as never,
          evidenceHash: "zz",
          at: "dün",
        })
      ).fields
    ).toMatchObject({
      contactId: expect.any(String) as string,
      channel: expect.any(String) as string,
      decision: expect.any(String) as string,
      evidenceHash: "Kanıt dosyası tanınmadı; dosyayı yeniden ekleyin.",
      at: "Tarihi kontrol edin.",
    });
    for (const at of ["2026-12-23", "2026-12-22T09:00:00.000Z"])
      expect(refusal(() => give(ALI, { at })).fields).toEqual({
        at: "İleri bir tarih kaydedilemez.",
      });
    expect(
      refusal(() => give(ALI, { revisionId: kvkk.id, decision: "given" }))
        .fields.decision
    ).toContain("bilgilendirildi");
    expect(
      refusal(() => give(ALI, { decision: "acknowledged" })).fields.decision
    ).toContain("Açık rıza metni");
    expect(refusal(() => give(ALI, { revisionId: uuid(9) })).reason).toBe(
      "revisionNotFound"
    );
    const withdraw = (contactId: string, notice: string) => () =>
      consents.withdraw({ contactId, notice, channel: "verbal" });
    expect(refusal(withdraw(ALI, "yok")).reason).toBe("noticeNotFound");
    expect(refusal(withdraw(ALI, "kvkk")).reason).toBe("notConsent");
    expect(refusal(withdraw(ALI, "photo")).reason).toBe("notGiven");
    expect(refusal(withdraw("x", "photo")).fields).toHaveProperty("contactId");
    expect(give(ALI, { decision: "refused" }).decision).toBe("refused");
    expect(refusal(withdraw(ALI, "photo")).reason).toBe("notGiven");
    expect(refusal(() => consents.has("x", "photo")).code).toBe("INVALID");
  });

  test("an unknown notice has no state", () => {
    const { consents } = opened();
    expect([
      consents.state(ALI, "yok"),
      consents.has(ALI, "yok"),
      consents.filter("yok", [ALI]),
    ]).toEqual([null, false, { allowed: [], denied: [ALI] }]);
    expect(
      refusal(() => consents.filter("photo", ["x"])).fields
    ).toHaveProperty("contactIds");
    expect(
      refusal(() => consents.filter("photo", "x" as never)).fields
    ).toHaveProperty("contactIds");
    expect(
      refusal(() =>
        consents.filter(
          "photo",
          Array.from({ length: LIMITS.contacts + 1 }, () => ALI)
        )
      ).fields.contactIds
    ).toContain("en çok 10000");
  });

  test("the records list filters and pages", () => {
    const { consents, give } = opened();
    give(ALI);
    give(AYSE);
    consents.withdraw({ contactId: AYSE, notice: "photo", channel: "verbal" });
    expect(consents.latest()).toMatchObject({
      total: 2,
      items: [
        { contactId: AYSE, decision: "withdrawn" },
        { contactId: ALI, decision: "given" },
      ],
    });
    expect(consents.latest({ limit: 1, offset: 1 }).items).toHaveLength(1);
    expect(consents.latest({ decision: "given" }).total).toBe(1);
    expect(refusal(() => consents.latest({ notice: "yok" })).reason).toBe(
      "noticeNotFound"
    );
    expect(
      Object.keys(
        refusal(() =>
          consents.latest({ decision: "x" as never, limit: 0, offset: -1 })
        ).fields
      )
    ).toEqual(["decision", "limit", "offset"]);
  });
});

describe("a relative who answers", () => {
  const representation = (contactId: string) =>
    contactId === ALI
      ? { required: true, contactIds: [ANNE] }
      : { required: false };

  test("a child's answer needs a relative who may give it", () => {
    const { give, consents } = opened({ representation });
    expect(refusal(() => give()).fields.givenBy).toContain("yakınını seçin");
    expect(
      refusal(() => give(ALI, { givenBy: { contactId: AYSE } })).fields.givenBy
    ).toContain("rıza veremez");
    expect(
      refusal(() => give(ALI, { givenBy: { name: "Biri" } })).fields.givenBy
    ).toContain("rıza veremez");
    const record = give(ALI, {
      givenBy: { contactId: ANNE, name: "Fatma", relation: "anne" },
    });
    expect(record.givenBy).toEqual({
      contactId: ANNE,
      name: "Fatma",
      relation: "anne",
    });
    expect(consents.has(ALI, "photo")).toBe(true);
    expect(
      refusal(() =>
        consents.withdraw({
          contactId: ALI,
          notice: "photo",
          channel: "verbal",
        })
      ).fields
    ).toHaveProperty("givenBy");
    expect(
      give(AYSE, { givenBy: { name: "Vasi Bey", relation: "vasi" } }).givenBy
        ?.contactId
    ).toBeNull();
    expect(give(AYSE).givenBy).toBeNull();
  });

  test("the person cannot answer as their own relative, nor nobody", () => {
    const { give } = opened();
    for (const givenBy of [{ contactId: ALI }, { contactId: "x" }, {}])
      expect(refusal(() => give(ALI, { givenBy })).fields.givenBy).toContain(
        "tanınmadı"
      );
    expect(
      refusal(() => give("x", { givenBy: { name: "A" } })).fields
    ).not.toHaveProperty("givenBy");
  });
});

describe("merged cards", () => {
  const withdraw = (contactId: string) =>
    ({ contactId, notice: "photo", channel: "verbal" }) as const;

  test("a consent moves with its card", () => {
    const { consents, give } = opened();
    give(ALI);
    give(ANNE, { givenBy: { contactId: ALI } });
    expect(consents.moveContact(ALI, AYSE, "Aynı kişi")).toEqual({
      moved: 2,
      lapsed: [],
    });
    expect(consents.has(AYSE, "photo")).toBe(true);
    expect(consents.history(ALI)).toEqual([]);
    expect(consents.history(ANNE)[0]?.givenBy?.contactId).toBe(AYSE);
  });

  test("a withdrawn consent never comes back by a merge", () => {
    const { consents, give } = opened();
    give(ALI);
    consents.withdraw(withdraw(ALI));
    give(AYSE);
    expect(consents.moveContact(ALI, AYSE)).toEqual({
      moved: 2,
      lapsed: ["photo"],
    });
    expect(consents.state(AYSE, "photo")).toMatchObject({
      valid: false,
      latest: { decision: "lapsed", channel: null },
    });
    give(AYSE);
    expect(consents.has(AYSE, "photo")).toBe(true);
  });

  test("a withdrawal that comes last needs no lapse; nor two that agree", () => {
    const { consents, give } = opened();
    give(ALI);
    give(AYSE);
    consents.withdraw(withdraw(AYSE));
    expect(consents.moveContact(ALI, AYSE).lapsed).toEqual([]);
    expect(consents.has(AYSE, "photo")).toBe(false);
    give(ALI);
    give(ANNE);
    expect(consents.moveContact(ALI, ANNE).lapsed).toEqual([]);
    expect(consents.has(ANNE, "photo")).toBe(true);
    expect(() => consents.moveContact(ALI, ALI)).toThrow(TypeError);
  });
});
