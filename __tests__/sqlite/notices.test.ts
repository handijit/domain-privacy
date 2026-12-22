import { sha256Hex } from "@handijitcom/data/sqlite";
import { expect, test } from "vitest";

import type { PrivacyEvent } from "../../lib/index";

import { refusal, setup, uuid } from "../support/clinic";

test("a text is published once per wording", () => {
  const events: PrivacyEvent[] = [];
  const { service } = setup({ options: { onEvent: (e) => events.push(e) } });
  const { notices } = service;
  const first = notices.publish("Aydınlatma metni");
  expect(first).toMatchObject({
    created: true,
    notice: {
      code: "kvkk",
      kind: "notice",
      title: "kvkk",
      language: "tr",
      revisions: 1,
      current: { revision: 1 },
    },
    revision: {
      revision: 1,
      textHash: sha256Hex("Aydınlatma metni"),
      effectiveOn: "2026-12-22",
      note: null,
    },
  });
  const again = notices.publish("  Aydınlatma metni\n", {
    title: "Aydınlatma",
    language: "en",
  });
  expect(again).toMatchObject({
    created: false,
    notice: { title: "Aydınlatma", language: "en" },
    revision: { id: first.revision.id },
  });
  const second = notices.publish("Yeni metin", { note: "Adres değişti" });
  expect(second.revision).toMatchObject({ revision: 2, note: "Adres değişti" });
  expect(second.notice.title).toBe("Aydınlatma");
  expect(notices.revisions("kvkk").map(({ revision }) => revision)).toEqual([
    2, 1,
  ]);
  expect(notices.revision(first.revision.id)).toEqual(first.revision);
  expect(events.map(({ type }) => type)).toEqual([
    "privacy.notice.published",
    "privacy.notice.published",
  ]);
});

test("a wording still ahead waits for its day", () => {
  const { service, setDay } = setup();
  const { notices } = service;
  notices.publish("A", { effectiveOn: "2027-01-01" });
  expect(notices.get("kvkk")).toMatchObject({ current: null, revisions: 1 });
  expect(refusal(() => notices.publish("B")).fields).toEqual({
    effectiveOn:
      "Yürürlük tarihi önceki sürümün yürürlük tarihinden (01.01.2027) önce olamaz.",
  });
  setDay("2027-01-01");
  expect(notices.get("kvkk")?.current?.text).toBe("A");
});

test("lists and lookups; an unknown notice is empty", () => {
  const { service } = setup();
  const { notices } = service;
  const { notice } = notices.publish("Foto", {
    code: "photo",
    kind: "consent",
  });
  notices.publish("Aydınlatma");
  expect(notices.list().map(({ code }) => code)).toEqual(["kvkk", "photo"]);
  expect(notices.list({ kind: "consent" }).map(({ code }) => code)).toEqual([
    "photo",
  ]);
  expect(notices.get(notice.id)?.code).toBe("photo");
  expect([
    notices.get("yok"),
    notices.get("!"),
    notices.revisions("yok"),
    notices.revision("x"),
    notices.revision(uuid(1)),
  ]).toEqual([null, null, [], null, null]);
});

test("a wrong input names its fields; a kind is fixed", () => {
  const { service } = setup();
  const { notices } = service;
  expect(
    refusal(() =>
      notices.publish("", {
        code: "Foto!",
        kind: "x" as never,
        language: "Türkçe",
        effectiveOn: "dün",
      })
    )
  ).toMatchObject({
    code: "INVALID",
    fields: {
      text: "Bu alan zorunlu.",
      code: expect.any(String) as string,
      kind: expect.any(String) as string,
      language: expect.any(String) as string,
      effectiveOn: "Tarihi kontrol edin.",
    },
  });
  notices.publish("A", { kind: "notice" });
  notices.publish("B", { kind: "notice" });
  expect(
    refusal(() => notices.publish("C", { kind: "consent" }))
  ).toMatchObject({
    reason: "kindFixed",
    message: expect.stringContaining("aydınlatma metni") as string,
  });
});
