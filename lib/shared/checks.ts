import { isCalendarDate, isId, isInstant } from "@handijitcom/data";

import { LIMITS } from "./constants";
import type { FieldErrors } from "./errors";
import { fillText } from "./texts";
import type { PrivacyTexts } from "./texts";

// The checks of every input, as a form shows them: each field's first problem in the program's
// words. A wrong type is a field error too, never a crash: inputs arrive from a screen.

const CODE_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const HASH_PATTERN = /^[0-9a-f]{64}$/;
const LANGUAGE_PATTERN = /^[a-z]{2,3}(-[A-Z]{2})?$/;

/** A trimmed text, or null for nothing, blanks or a value that is no text. */
const cleanText = (value: unknown): string | null => {
  const text =
    typeof value === "string" ? value.replace(/\r\n?/g, "\n").trim() : "";
  return text === "" ? null : text;
};

/** Whether a value has the form of a notice's code. */
const isNoticeCode = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= LIMITS.code &&
  CODE_PATTERN.test(value);

/** The fields of an input that may not be an object at all. */
const fieldsOf = (input: unknown): Record<string, unknown> =>
  typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)
    : {};

/** The checks of one input: each answers the clean value, or null after noting the problem. */
type Checker = {
  readonly errors: FieldErrors;
  readonly note: (
    field: string,
    problem: keyof PrivacyTexts["fields"],
    values?: Readonly<Record<string, string | number>>
  ) => null;
  readonly text: (
    field: string,
    value: unknown,
    options: { max: number; required?: keyof PrivacyTexts["fields"] }
  ) => string | null;
  readonly choice: <T extends string>(
    field: string,
    value: unknown,
    list: readonly T[]
  ) => T | null;
  readonly id: (field: string, value: unknown) => string | null;
  readonly code: (field: string, value: unknown) => string | null;
  readonly language: (field: string, value: unknown) => string | null;
  readonly hash: (field: string, value: unknown) => string | null;
  readonly day: (field: string, value: unknown) => string | null;
  /** An instant or a calendar day, as given. */
  readonly moment: (field: string, value: unknown) => string | null;
  /** A whole number from `min` (1) to `max`. */
  readonly whole: (
    field: string,
    value: unknown,
    options: { min?: 0 | 1; max: number }
  ) => number | null;
};

const createChecker = (texts: PrivacyTexts): Checker => {
  const errors: FieldErrors = {};
  const note: Checker["note"] = (field, problem, values) => {
    errors[field] ??= fillText(texts.fields[problem], values);
    return null;
  };
  const matching =
    <T>(
      problem: keyof PrivacyTexts["fields"],
      fits: (value: unknown) => value is T,
      values?: Readonly<Record<string, number>>
    ) =>
    (field: string, value: unknown): T | null =>
      fits(value) ? value : note(field, problem, values);
  return {
    errors,
    note,
    text: (field, value, { max, required }) => {
      const text = cleanText(value);
      if (text === null)
        return required === undefined ? null : note(field, required);
      return text.length > max ? note(field, "tooLong", { max }) : text;
    },
    choice: <T extends string>(
      field: string,
      value: unknown,
      list: readonly T[]
    ) =>
      list.includes(value as T) ? (value as T) : note(field, "invalidChoice"),
    id: matching("invalidRecord", isId as (value: unknown) => value is string),
    code: matching("invalidCode", isNoticeCode, { max: LIMITS.code }),
    language: matching(
      "invalidChoice",
      (value): value is string =>
        typeof value === "string" && LANGUAGE_PATTERN.test(value)
    ),
    hash: matching(
      "invalidEvidence",
      (value): value is string =>
        typeof value === "string" && HASH_PATTERN.test(value)
    ),
    day: matching("invalidDate", isCalendarDate),
    moment: matching(
      "invalidDate",
      (value): value is string => isCalendarDate(value) || isInstant(value)
    ),
    whole: (field, value, { min = 1, max }) =>
      Number.isInteger(value) &&
      (value as number) >= min &&
      (value as number) <= max
        ? (value as number)
        : note(field, min === 0 ? "invalidOffset" : "invalidRange", { max }),
  };
};

export { cleanText, createChecker, fieldsOf, isNoticeCode };
export type { Checker };
