import { expect, test } from "vitest";

import * as pure from "../lib/index";
import * as sqlite from "../lib/sqlite";
import * as testing from "../lib/testing";

const names = (module: object): string[] => Object.keys(module).sort();

// The sentinel of the public contract: a name that appears or disappears here is a release
// decision (minor or major), never an accident.
test("sentinel: every entry exports exactly its documented names", () => {
  expect(names(pure)).toEqual(
    [
      "CONSENT_CHANNELS",
      "CONSENT_STATES",
      "COUNT_FROM",
      "DECISIONS",
      "DEFAULT_NOTICE_CODE",
      "DISPOSAL_METHODS",
      "DISPOSAL_OUTCOMES",
      "DISPOSAL_REASONS",
      "GROUP_ACTIONS",
      "KVKK_FIGURES",
      "LIMITS",
      "NOTICE_KINDS",
      "PRIVACY_REFUSAL_CODES",
      "PRIVACY_TEXTS",
      "PrivacyError",
      "RETENTION_UNITS",
      "cleanText",
      "createChecker",
      "dayInWords",
      "fieldsOf",
      "fillText",
      "isNoticeCode",
      "isPrivacyError",
      "isStanding",
      "mergePrivacyTexts",
      "privacyError",
      "retentionCutoff",
      "retentionEnd",
      "revivePrivacyError",
    ].sort()
  );
  expect(names(sqlite)).toEqual(
    [
      "PRIVACY_MODULE",
      "PRIVACY_SCHEMA_SQL",
      "PRIVACY_SCHEMA_STEPS",
      "PRIVACY_SCHEMA_VERSION",
      "PRIVACY_TABLES",
      "createPrivacyService",
      "migratePrivacySchema",
      "privacySchemaVersion",
    ].sort()
  );
  expect(names(testing)).toEqual(["findText"]);
});
