#!/bin/sh
# The gate measures the source; this measures the tarball a consumer installs. It packs the built
# package, installs the tarball into an empty project with its peers at the lockfile's versions,
# loads every entry by its published name as an ES module and as CommonJS, and runs real work
# through each: a consent given and withdrawn, and a person destroyed with nothing left of them.
# Run it after `npm run build`. Network access is needed for the peers.
set -e

ROOT="$(pwd)"
TARBALL="$ROOT/$(npm pack --silent | tail -n 1)"

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"; rm -f "$TARBALL"' EXIT
cd "$WORK"
npm init -y >/dev/null
npx --prefix "$ROOT" handijit-smoke-install "$ROOT" --tarball "$TARBALL" \
  @handijitcom/data @handijitcom/date @handijitcom/decimal @handijitcom/tr

cat > esm.mjs <<'JS'
import { DatabaseSync } from "node:sqlite";

import { defineTable } from "@handijitcom/data";
import { COMMON_COLUMNS_SQL, createDataContext, createStore, migrateDataTables } from "@handijitcom/data/sqlite";
import { isPrivacyError, retentionEnd } from "@handijitcom/domain-privacy";
import { createPrivacyService, migratePrivacySchema } from "@handijitcom/domain-privacy/sqlite";
import { findText } from "@handijitcom/domain-privacy/testing";

const db = new DatabaseSync(":memory:");
migrateDataTables(db);
migratePrivacySchema(db);
db.exec(`CREATE TABLE party_contact (${COMMON_COLUMNS_SQL}, name TEXT NOT NULL)`);
const table = defineTable({
  name: "party_contact", prefix: "party_", class: "main", columns: { name: { type: "text" } }, description: "A person.",
});
const data = createDataContext(db);
const { id } = createStore(data, table).insert({ name: "Zeynep" });
const { notices, consents, disposal } = createPrivacyService(data, {
  subjects: [{ type: "party.contact", table }],
});
const { revision } = notices.publish("Metin", { code: "photo", kind: "consent" });
consents.record({ contactId: id, revisionId: revision.id, channel: "signature" });
const given = consents.has(id, "photo");
consents.withdraw({ contactId: id, notice: "photo", channel: "verbal" });
let reason;
try {
  consents.withdraw({ contactId: id, notice: "photo", channel: "verbal" });
} catch (error) {
  if (isPrivacyError(error)) reason = error.details.reason;
}
const run = await disposal.execute({ reason: "request", items: [{ subject: "party.contact", id }] });
if (
  !given ||
  reason !== "notGiven" ||
  run.items[0].outcome !== "done" ||
  run.finishedAt === null ||
  findText(db, "Zeynep").length !== 0 ||
  retentionEnd("2020-03-04", { period: 5, unit: "year", countFrom: "year_end" }) !== "2026-01-01"
)
  throw new Error("ESM: the entries do not work together");
console.log("@handijitcom/domain-privacy and its /sqlite, /testing entries: ESM OK");
JS

cat > cjs.cjs <<'JS'
const { DatabaseSync } = require("node:sqlite");

const { migrateDataTables } = require("@handijitcom/data/sqlite");
const { PrivacyError } = require("@handijitcom/domain-privacy");
const { migratePrivacySchema, PRIVACY_SCHEMA_VERSION } = require("@handijitcom/domain-privacy/sqlite");
const { findText } = require("@handijitcom/domain-privacy/testing");

if (new PrivacyError("x", "BLOCKED").name !== "PrivacyError")
  throw new Error("CJS: the pure entry is broken");
const db = new DatabaseSync(":memory:");
migrateDataTables(db);
if (migratePrivacySchema(db).to !== PRIVACY_SCHEMA_VERSION || findText(db, "x-y-z").length !== 0)
  throw new Error("CJS: the sqlite or testing entry is broken");
console.log("@handijitcom/domain-privacy and its /sqlite, /testing entries: CJS OK");
JS

node esm.mjs
node cjs.cjs
