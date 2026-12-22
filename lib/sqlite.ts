// The data process's entry: the module's tables and migration, and the service over the host's
// data context.
import type { PrivacyServiceOptions, Representation } from "./sqlite/context";
import {
  migratePrivacySchema,
  PRIVACY_MODULE,
  PRIVACY_SCHEMA_SQL,
  PRIVACY_SCHEMA_STEPS,
  PRIVACY_SCHEMA_VERSION,
  privacySchemaVersion,
} from "./sqlite/schema";
import type { MigratePrivacyOptions } from "./sqlite/schema";
import { createPrivacyService } from "./sqlite/service";
import type { PrivacyService } from "./sqlite/service";
import { PRIVACY_TABLES } from "./sqlite/tables";

export {
  createPrivacyService,
  migratePrivacySchema,
  PRIVACY_MODULE,
  PRIVACY_SCHEMA_SQL,
  PRIVACY_SCHEMA_STEPS,
  PRIVACY_SCHEMA_VERSION,
  PRIVACY_TABLES,
  privacySchemaVersion,
};
export type {
  MigratePrivacyOptions,
  PrivacyService,
  PrivacyServiceOptions,
  Representation,
};
