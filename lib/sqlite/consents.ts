import { isCalendarDate, isId } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import {
  CONSENT_CHANNELS,
  CONSENT_STATES,
  DECISIONS,
  fieldsOf,
  isStanding,
  LIMITS,
} from "@handijitcom/domain-privacy";
import type {
  AnswerInput,
  Checker,
  ConsentChannel,
  ConsentRecord,
  ConsentsApi,
  ConsentState,
  ConsentStatus,
  Decision,
  NoticeKind,
} from "@handijitcom/domain-privacy";

import type { Context } from "./context";
import type { NoticeReads, NoticeRow, RevisionRow } from "./notices";

type ConsentRow = {
  id: string;
  contact_id: string;
  notice_id: string;
  revision_id: string;
  decision: ConsentStatus;
  channel: ConsentChannel | null;
  decided_at: string;
  given_by_contact_id: string | null;
  given_by_name: string | null;
  given_by_relation: string | null;
  evidence_hash: string | null;
  note: string | null;
  created_at: string;
  revision: number;
  code: string;
  kind: NoticeKind;
};

const COLUMNS = "c.*, r.revision AS revision, n.code AS code, n.kind AS kind";
const JOINS = `JOIN privacy_notice_revision r ON r.id = c.revision_id
  JOIN privacy_notice n ON n.id = c.notice_id`;
const NEWEST = "c.decided_at DESC, c.created_at DESC, c.id DESC";
/** Each person's latest decision on each notice. */
const LATEST = `SELECT * FROM (
  SELECT c.*, ROW_NUMBER() OVER (
    PARTITION BY c.contact_id, c.notice_id ORDER BY ${NEWEST}) AS place
  FROM privacy_consent c) WHERE place = 1`;

const toRecord = (row: ConsentRow): ConsentRecord => ({
  id: row.id,
  contactId: row.contact_id,
  noticeId: row.notice_id,
  code: row.code,
  kind: row.kind,
  revisionId: row.revision_id,
  revision: row.revision,
  decision: row.decision,
  channel: row.channel,
  decidedAt: row.decided_at,
  // Someone who answered and was destroyed since leaves their relation only.
  givenBy:
    row.given_by_contact_id === null &&
    row.given_by_name === null &&
    row.given_by_relation === null
      ? null
      : {
          contactId: row.given_by_contact_id,
          name: row.given_by_name,
          relation: row.given_by_relation,
        },
  evidenceHash: row.evidence_hash,
  note: row.note,
  recordedAt: row.created_at,
});

const createConsents = (
  context: Context,
  notices: NoticeReads
): ConsentsApi => {
  const {
    data,
    options,
    stores,
    get,
    all,
    check,
    dayOf,
    dayStart,
    emit,
    fail,
  } = context;

  const latestRow = (contactId: string, noticeId: string) =>
    get<ConsentRow>(
      `SELECT ${COLUMNS} FROM privacy_consent c ${JOINS}
        WHERE c.contact_id = ? AND c.notice_id = ? ORDER BY ${NEWEST} LIMIT 1`,
      contactId,
      noticeId
    );

  /** A decision on the wording in force, or on one published to follow it, needs no new answer. */
  const isCurrent = (row: ConsentRow): boolean =>
    row.revision >= (notices.current(row.notice_id)?.revision ?? 1);

  const stateOf = (contactId: string, notice: NoticeRow): ConsentState => {
    const latest = latestRow(contactId, notice.id);
    return {
      noticeId: notice.id,
      code: notice.code,
      kind: notice.kind,
      title: notice.title,
      latest: latest === undefined ? null : toRecord(latest),
      valid: latest !== undefined && isStanding(latest.decision),
      current: latest !== undefined && isCurrent(latest),
    };
  };

  /** Who answered: the engine says who may, and for whom someone must. */
  const checkGiver = (
    c: Checker,
    given: Record<string, unknown>,
    contactId: string | null,
    on: string
  ) => {
    const absent = given.givenBy === null || given.givenBy === undefined;
    const fields = fieldsOf(given.givenBy);
    const id = fields.contactId ?? null;
    const giver = {
      given_by_contact_id: id as string | null,
      given_by_name: c.text("givenBy.name", fields.name, { max: LIMITS.name }),
      given_by_relation: c.text("givenBy.relation", fields.relation, {
        max: LIMITS.relation,
      }),
    };
    if (
      !absent &&
      (id === null
        ? giver.given_by_name === null
        : !isId(id) || id === contactId)
    )
      c.note("givenBy", "representativeInvalid");
    if (contactId === null || options.representation === undefined)
      return giver;
    const { required, contactIds } = options.representation(contactId, on);
    if (absent) {
      if (required) c.note("givenBy", "representativeRequired");
    } else if (contactIds !== undefined && !contactIds.includes(id as string))
      c.note("givenBy", "representativeNotAllowed");
    return giver;
  };

  /** Checks an answer and writes it; `find` names the wording and what was decided on it. */
  const answer = (
    input: AnswerInput,
    find: (
      c: Checker,
      given: Record<string, unknown>,
      contactId: string | null
    ) => {
      revision: RevisionRow;
      notice: NoticeRow;
      decision: Decision | null;
    } | null
  ): ConsentRecord =>
    data.transaction(() => {
      const values = check((c) => {
        const given = fieldsOf(input);
        const now = data.now();
        const contactId = c.id("contactId", given.contactId);
        const at = given.at === undefined ? now : c.moment("at", given.at);
        const isDay = isCalendarDate(at);
        const on = at === null ? dayOf(now) : isDay ? at : dayOf(at);
        if (
          on > dayOf(now) ||
          (at !== null && !isDay && Date.parse(at) > Date.parse(now))
        )
          c.note("at", "future");
        const rest = {
          channel: c.choice("channel", given.channel, CONSENT_CHANNELS),
          ...checkGiver(c, given, contactId, on),
          evidence_hash:
            given.evidenceHash === null || given.evidenceHash === undefined
              ? null
              : c.hash("evidenceHash", given.evidenceHash),
          note: c.text("note", given.note, { max: LIMITS.note }),
        };
        const found = find(c, given, contactId);
        if (found === null || contactId === null || at === null) return null;
        const { revision, notice, decision } = found;
        const latest = latestRow(contactId, notice.id);
        // A bare day says nothing of the hour: it follows what is already recorded that day.
        const decidedAt = !isDay
          ? new Date(at).toISOString()
          : on === dayOf(now)
            ? now
            : latest !== undefined && dayOf(latest.decided_at) === on
              ? latest.decided_at
              : dayStart(on);
        if (decision === "withdrawn") {
          if (latest?.decision !== "given") return fail("notGiven");
          if (decidedAt < latest.decided_at) c.note("at", "beforeConsent");
        }
        return {
          contact_id: contactId,
          notice_id: notice.id,
          revision_id: revision.id,
          decision,
          decided_at: decidedAt,
          ...rest,
        };
      }) as Record<string, unknown>;
      const { id } = stores.consent.insert(values) as { id: string };
      const consent = toRecord(
        get<ConsentRow>(
          `SELECT ${COLUMNS} FROM privacy_consent c ${JOINS} WHERE c.id = ?`,
          id
        ) as ConsentRow
      );
      emit({ type: "privacy.consent.recorded", consent });
      return consent;
    });

  const requireNotice = (notice: unknown): NoticeRow =>
    notices.notice(notice) ?? fail("noticeNotFound");

  const checkId = (field: string, value: unknown): string =>
    check((c) => c.id(field, value)) as string;

  const filter: ConsentsApi["filter"] = (
    notice,
    contactIds,
    { current = false } = {}
  ) => {
    check((c) => {
      if (!Array.isArray(contactIds) || !contactIds.every((id) => isId(id)))
        c.note("contactIds", "invalidRecord");
      else if (contactIds.length > LIMITS.contacts)
        c.note("contactIds", "tooMany", { max: LIMITS.contacts });
    });
    const ids = [...new Set(contactIds)];
    const row = notices.notice(notice);
    if (row === undefined) return { allowed: [], denied: ids };
    const standing = new Set(
      all<ConsentRow>(
        `SELECT ${COLUMNS} FROM (
           SELECT c.*, ROW_NUMBER() OVER (PARTITION BY c.contact_id ORDER BY ${NEWEST}) AS place
             FROM privacy_consent c
            WHERE c.notice_id = ? AND c.contact_id IN (SELECT value FROM json_each(?))
         ) c ${JOINS} WHERE c.place = 1`,
        row.id,
        JSON.stringify(ids)
      )
        .filter(
          (latest) =>
            isStanding(latest.decision) && (!current || isCurrent(latest))
        )
        .map((latest) => latest.contact_id)
    );
    return {
      allowed: ids.filter((id) => standing.has(id)),
      denied: ids.filter((id) => !standing.has(id)),
    };
  };

  return {
    record: (input) =>
      answer(input, (c, given) => {
        const revision = notices.revision(given.revisionId);
        if (revision === undefined) return fail("revisionNotFound");
        const notice = requireNotice(revision.notice_id);
        const isNotice = notice.kind === "notice";
        const decision =
          given.decision === undefined
            ? isNotice
              ? "acknowledged"
              : "given"
            : c.choice("decision", given.decision, DECISIONS);
        if (decision !== null && isNotice !== (decision === "acknowledged"))
          c.note("decision", isNotice ? "noticeDecision" : "consentDecision");
        return { revision, notice, decision };
      }),
    withdraw: (input) =>
      answer(input, (_c, given, contactId) => {
        const notice = requireNotice(given.notice);
        if (notice.kind !== "consent") fail("notConsent");
        if (contactId === null) return null;
        const latest = latestRow(contactId, notice.id);
        return latest === undefined
          ? fail("notGiven")
          : {
              revision: notices.revision(latest.revision_id) as RevisionRow,
              notice,
              decision: "withdrawn",
            };
      }),
    state: (contactId, notice) => {
      const id = checkId("contactId", contactId);
      const row = notices.notice(notice);
      return row === undefined ? null : stateOf(id, row);
    },
    states: (contactId) => {
      const id = checkId("contactId", contactId);
      return notices.all().map((row) => stateOf(id, row));
    },
    has: (contactId, notice, { current = false } = {}) => {
      const id = checkId("contactId", contactId);
      const row = notices.notice(notice);
      if (row === undefined) return false;
      const state = stateOf(id, row);
      return state.valid && (!current || state.current);
    },
    history: (contactId, notice) => {
      const id = checkId("contactId", contactId);
      const noticeId =
        notice === undefined ? null : (notices.notice(notice)?.id ?? "");
      return all<ConsentRow>(
        `SELECT ${COLUMNS} FROM privacy_consent c ${JOINS}
          WHERE c.contact_id = ? AND (? IS NULL OR c.notice_id = ?) ORDER BY ${NEWEST}`,
        id,
        noticeId,
        noticeId
      ).map(toRecord);
    },
    latest: ({ notice, decision, current, limit = 100, offset = 0 } = {}) => {
      check((c) => {
        if (decision !== undefined)
          c.choice("decision", decision, CONSENT_STATES);
        c.whole("limit", limit, { max: LIMITS.page });
        c.whole("offset", offset, { min: 0, max: Number.MAX_SAFE_INTEGER });
      });
      const where = ["1 = 1"];
      const params: SqlValue[] = [];
      if (notice !== undefined) {
        where.push("c.notice_id = ?");
        params.push(requireNotice(notice).id);
      }
      if (decision !== undefined) {
        where.push("c.decision = ?");
        params.push(decision);
      }
      if (current !== undefined) {
        // The wording in force today of the decision's notice, the first while none is.
        where.push(`(r.revision >= COALESCE((SELECT MAX(f.revision)
          FROM privacy_notice_revision f
          WHERE f.notice_id = c.notice_id AND f.effective_on <= ?), 1)) = ?`);
        params.push(dayOf(), current ? 1 : 0);
      }
      const from = `FROM (${LATEST}) c ${JOINS} WHERE ${where.join(" AND ")}`;
      return {
        items: all<ConsentRow>(
          `SELECT ${COLUMNS} ${from} ORDER BY ${NEWEST} LIMIT ? OFFSET ?`,
          ...params,
          limit,
          offset
        ).map(toRecord),
        total: (
          get<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, ...params) as {
            n: number;
          }
        ).n,
      };
    },
    filter,
    moveContact: (fromId, toId, reason = null) => {
      checkId("fromId", fromId);
      checkId("toId", toId);
      if (fromId === toId)
        throw new TypeError(
          "consents.moveContact: a card cannot be moved to itself"
        );
      return data.transaction(() => {
        const pairs = notices.all().flatMap((notice) => {
          const from = latestRow(fromId, notice.id);
          const to = latestRow(toId, notice.id);
          return from === undefined || to === undefined
            ? []
            : [{ notice, from, to }];
        });
        let moved = 0;
        for (const column of ["contact_id", "given_by_contact_id"])
          for (const { id } of all<{ id: string }>(
            `SELECT id FROM privacy_consent WHERE ${column} = ? ORDER BY id`,
            fromId
          )) {
            // The bond moves without a new version, as data's `mergeRecords` moves a reference.
            data.db
              .prepare(`UPDATE privacy_consent SET ${column} = ? WHERE id = ?`)
              .run(toId, id);
            data.journal.append({
              table: "privacy_consent",
              rowId: id,
              op: "update",
              version: null,
              changes: { [column]: [fromId, toId] },
              reason,
            });
            moved += 1;
          }
        const lapsed: string[] = [];
        for (const { notice, from, to } of pairs) {
          const latest = latestRow(toId, notice.id) as ConsentRow;
          if (
            isStanding(from.decision) === isStanding(to.decision) ||
            !isStanding(latest.decision)
          )
            continue;
          stores.consent.insert({
            contact_id: toId,
            notice_id: notice.id,
            revision_id: latest.revision_id,
            decision: "lapsed",
            channel: null,
            decided_at: data.now(),
          });
          lapsed.push(notice.code);
        }
        return { moved, lapsed };
      });
    },
  };
};

export { createConsents };
