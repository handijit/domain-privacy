import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  JsonValue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

import { fillText } from "./texts";
import type { PrivacyTexts } from "./texts";

/**
 * Why an operation was refused, in the refusal codes every package shares (ORTAK §10):
 * `INVALID` an input to correct (`fields`), `NOT_FOUND`, `WRONG_STATUS` (a withdrawal without a
 * consent, another kind under a published code), `BLOCKED` (the file is busy). `details.reason`
 * names the refusal. A stale `version` is data's `VERSION_CONFLICT`. A record that may not be
 * destroyed is not an error: the plan and the run say what holds it.
 */
type PrivacyErrorCode = "INVALID" | "NOT_FOUND" | "WRONG_STATUS" | "BLOCKED";

/** The code of each refusal (`details.reason`). */
const PRIVACY_REFUSAL_CODES = Object.freeze({
  invalid: "INVALID",
  noticeNotFound: "NOT_FOUND",
  revisionNotFound: "NOT_FOUND",
  ruleNotFound: "NOT_FOUND",
  runNotFound: "NOT_FOUND",
  kindFixed: "WRONG_STATUS",
  notGiven: "WRONG_STATUS",
  notConsent: "WRONG_STATUS",
  cleanupBusy: "BLOCKED",
} as const satisfies Record<keyof PrivacyTexts["errors"], PrivacyErrorCode>);

/** The refusal behind an error, in its `details.reason`. */
type PrivacyRefusal = keyof typeof PRIVACY_REFUSAL_CODES;

/** The field errors of a form: field name to the sentence shown under it. */
type FieldErrors = Record<string, string>;

/**
 * A refusal with a sentence for the user (Turkish by default, from the program's texts), a
 * `code`, the fields to correct and `details.reason`: `@handijitcom/data`'s `ServiceError`, so
 * the data process's bridge carries it to a screen whole.
 */
class PrivacyError extends ServiceError<PrivacyErrorCode> {
  constructor(
    message: string,
    code: PrivacyErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "PrivacyError";
  }
}

/** True for a `PrivacyError`, also one from another copy of this package or process. */
const isPrivacyError = (value: unknown): value is PrivacyError =>
  isServiceError(value, "PrivacyError");

/** A `PrivacyError` for a refusal: its sentence filled in, its code, fields and details. */
const privacyError = (
  texts: PrivacyTexts,
  reason: PrivacyRefusal,
  values: Readonly<Record<string, string | number>> = {},
  {
    fields = {},
    details = {},
  }: {
    fields?: FieldErrors;
    details?: Readonly<Record<string, JsonValue>>;
  } = {}
): PrivacyError =>
  new PrivacyError(
    fillText(texts.errors[reason], values),
    PRIVACY_REFUSAL_CODES[reason],
    {
      fields: Object.entries(fields).map(([field, message]) => ({
        field,
        message,
      })),
      details: { ...details, reason },
    }
  );

/** A `PrivacyError` rebuilt from a failure that crossed a process (data's client). */
const revivePrivacyError = (failure: ServiceFailure): PrivacyError =>
  new PrivacyError(failure.message, failure.code as PrivacyErrorCode, {
    fields: failure.fields,
    details: failure.details,
  });

export {
  isPrivacyError,
  PRIVACY_REFUSAL_CODES,
  PrivacyError,
  privacyError,
  revivePrivacyError,
};
export type { FieldErrors, PrivacyErrorCode, PrivacyRefusal };
