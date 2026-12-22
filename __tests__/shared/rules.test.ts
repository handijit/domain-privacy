import { addDays } from "@handijitcom/date";
import { describe, expect, test } from "vitest";

import {
  cleanText,
  createChecker,
  dayInWords,
  fieldsOf,
  fillText,
  isNoticeCode,
  isPrivacyError,
  isStanding,
  LIMITS,
  mergePrivacyTexts,
  PRIVACY_REFUSAL_CODES,
  PRIVACY_TEXTS,
  privacyError,
  retentionCutoff,
  retentionEnd,
  revivePrivacyError,
} from "../../lib/index";
import type { RetentionPeriod } from "../../lib/index";

describe("the retention calendar", () => {
  test("counts from the day itself or from the year's end", () => {
    const five = { period: 5, unit: "year" } as const;
    expect(retentionEnd("2020-03-04", five)).toBe("2025-03-04");
    expect(retentionEnd("2020-03-04", { ...five, countFrom: "year_end" })).toBe(
      "2026-01-01"
    );
    expect(retentionEnd("2026-01-31", { period: 1, unit: "month" })).toBe(
      "2026-02-28"
    );
    expect(retentionEnd("2024-02-29", { period: 1, unit: "year" })).toBe(
      "2025-02-28"
    );
  });

  test("the cutoff is exactly the last day whose period has ended", () => {
    const rules: RetentionPeriod[] = [
      { period: 45, unit: "day" },
      { period: 1, unit: "month" },
      { period: 13, unit: "month" },
      { period: 1, unit: "year" },
      { period: 4, unit: "year" },
    ];
    for (const rule of rules)
      for (const countFrom of ["anchor", "year_end"] as const)
        for (let i = 0; i < 800; i += 1) {
          const today = addDays("2023-12-20", i);
          const cutoff = retentionCutoff(today, { ...rule, countFrom });
          const ends = (day: string) =>
            retentionEnd(day, { ...rule, countFrom }) <= today;
          expect([today, ends(cutoff), ends(addDays(cutoff, 1))]).toEqual([
            today,
            true,
            false,
          ]);
        }
  });

  test("a day in words", () => {
    expect(dayInWords("2026-12-22")).toBe("22.12.2026");
  });
});

describe("the checks", () => {
  test("texts, codes and inputs of any type", () => {
    expect(cleanText("  a\r\nb\rc ")).toBe("a\nb\nc");
    expect([cleanText("  "), cleanText(5)]).toEqual([null, null]);
    expect(["kvkk", "photo.v2", "Foto", "", 5].map(isNoticeCode)).toEqual([
      true,
      true,
      false,
      false,
      false,
    ]);
    expect(isNoticeCode("a".repeat(LIMITS.code + 1))).toBe(false);
    expect([fieldsOf(null), fieldsOf("x"), fieldsOf({ a: 1 })]).toEqual([
      {},
      {},
      { a: 1 },
    ]);
  });

  test("each field keeps its first problem, in the program's words", () => {
    const c = createChecker(
      mergePrivacyTexts({ fields: { invalidDate: "Tarih?" } })
    );
    expect(c.text("a", " ", { max: 5 })).toBeNull();
    expect(c.text("b", "uzun metin", { max: 5 })).toBeNull();
    expect(c.text("b", "", { max: 5, required: "required" })).toBeNull();
    expect(c.day("c", "2026-02-30")).toBeNull();
    expect(c.whole("d", 0, { max: 9 })).toBeNull();
    expect(c.whole("e", -1, { min: 0, max: 9 })).toBeNull();
    expect(c.language("f", "Turkish")).toBeNull();
    expect(c.language("g", "en-GB")).toBe("en-GB");
    expect(c.moment("h", "2026-12-22T07:00:00.000Z")).not.toBeNull();
    expect(c.errors).toEqual({
      b: "En çok 5 karakter olabilir.",
      c: "Tarih?",
      d: "1 ile 9 arasında bir tam sayı girin.",
      e: PRIVACY_TEXTS.fields.invalidOffset,
      f: PRIVACY_TEXTS.fields.invalidChoice,
    });
  });

  test("only acknowledged and given stand", () => {
    expect(
      (
        ["acknowledged", "given", "refused", "withdrawn", "lapsed"] as const
      ).filter(isStanding)
    ).toEqual(["acknowledged", "given"]);
  });
});

describe("texts and errors", () => {
  test("a mark without a value stays; a prototype's name is no value", () => {
    expect(fillText("{a} {b} {constructor}", { a: 1 })).toBe(
      "1 {b} {constructor}"
    );
    expect(mergePrivacyTexts()).toEqual(PRIVACY_TEXTS);
  });

  test("a refusal carries its code, fields and reason, across processes too", () => {
    const error = privacyError(
      PRIVACY_TEXTS,
      "kindFixed",
      { kind: "x" },
      { fields: { kind: "y" }, details: { code: "kvkk" } }
    );
    const failure = {
      name: error.name,
      code: error.code,
      message: error.message,
      fields: error.fields,
      details: error.details,
    };
    const revived = revivePrivacyError(failure);
    expect(isPrivacyError(revived)).toBe(true);
    expect(isPrivacyError(new Error("x"))).toBe(false);
    expect(failure).toEqual({
      name: "PrivacyError",
      code: "WRONG_STATUS",
      message: expect.stringContaining("bir x var") as string,
      fields: [{ field: "kind", message: "y" }],
      details: { code: "kvkk", reason: "kindFixed" },
    });
    expect(revived.message).toBe(error.message);
    expect(privacyError(PRIVACY_TEXTS, "runNotFound").fields).toEqual([]);
    expect(Object.keys(PRIVACY_REFUSAL_CODES)).toEqual(
      Object.keys(PRIVACY_TEXTS.errors)
    );
  });
});
