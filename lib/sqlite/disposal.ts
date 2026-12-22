import { mergedId } from "@handijitcom/data/sqlite";
import { addMonths } from "@handijitcom/date";

import {
  dayInWords,
  DISPOSAL_METHODS,
  DISPOSAL_OUTCOMES,
  DISPOSAL_REASONS,
  fieldsOf,
  fillText,
  LIMITS,
  PRIVACY_TEXTS,
} from "@handijitcom/domain-privacy";
import type {
  Checker,
  DisposalApi,
  DisposalGroup,
  DisposalItem,
  DisposalMethod,
  DisposalOutcome,
  DisposalPlan,
  DisposalReason,
  DisposalRun,
  DisposalSubject,
  GroupCount,
  Hold,
  HoldInput,
  RetentionRule,
} from "@handijitcom/domain-privacy";

import type { Context } from "./context";
import { createErasure } from "./erasure";
import type { Work } from "./erasure";
import type { RetentionReads } from "./retention";
import { PRIVACY_TABLES } from "./tables";

type RunRow = {
  id: string;
  created_at: string;
  reason: DisposalReason;
  cleaned_at: string | null;
  finished_at: string | null;
};

type ItemRow = {
  id: string;
  subject_type: string;
  subject_id: string;
  rule_id: string | null;
  method: DisposalMethod;
  outcome: DisposalOutcome | null;
  details: string | null;
  settled_at: string | null;
};

type Details = Pick<DisposalItem, "causes" | "groups">;

const NO_VALUES = () => ({});

const latestOf = (days: readonly string[]): string =>
  days.reduce((last, day) => (day > last ? day : last));

const toItem = (row: ItemRow): DisposalItem => ({
  subject: row.subject_type,
  id: row.subject_id,
  method: row.method,
  ruleId: row.rule_id,
  outcome: row.outcome,
  ...(row.details === null
    ? { causes: [], groups: [] }
    : (JSON.parse(row.details) as Details)),
  settledAt: row.settled_at,
});

const createDisposal = (
  context: Context,
  subjects: ReadonlyMap<string, DisposalSubject>,
  retention: RetentionReads
): DisposalApi => {
  const { data, options, texts, stores, get, all, check, dayOf, emit, fail } =
    context;
  const erasure = createErasure(context);
  const person = options.personSubject ?? "party.contact";
  const interval = options.periodicIntervalMonths as number;

  /** The record and every card merged into it: they are one person's. */
  const cardsOf = (table: string, id: string): string[] =>
    all<{ id: string }>(
      `WITH RECURSIVE card (id) AS (
         SELECT ?
         UNION
         SELECT m.old_id FROM data_merge_map m JOIN card ON m.new_id = card.id
          WHERE m.table_name = ? AND m.deleted_at IS NULL
       ) SELECT id FROM card`,
      id,
      table
    ).map((row) => row.id);

  /** The consents of the people being destroyed, and their names on others' consents. */
  const consentGroups = (cards: readonly string[]): DisposalGroup[] => {
    const list = JSON.stringify(cards);
    const ids = (where: string): string[] =>
      all<{ id: string }>(
        `SELECT id FROM privacy_consent WHERE ${where} ORDER BY id`,
        list
      ).map((row) => row.id);
    const table = PRIVACY_TABLES.consent;
    const own = ids("contact_id IN (SELECT value FROM json_each(?))");
    const given = ids(
      "given_by_contact_id IN (SELECT value FROM json_each(?))"
    ).filter((id) => !own.includes(id));
    return [
      { table, ids: own, action: "delete" },
      {
        table,
        ids: given,
        action: "anonymize",
        values: { given_by_contact_id: null, given_by_name: null },
      },
    ];
  };

  const toWork = (group: DisposalGroup): Work => ({
    table: group.table,
    ids: erasure.present(group.table, group.ids),
    action: group.action,
    valuesOf: "values" in group ? () => group.values : NO_VALUES,
    basis: ("basis" in group ? group.basis : null) ?? null,
    until: ("until" in group ? group.until : null) ?? null,
    ...(group.action === "owner"
      ? {
          dispose: group.dispose,
          includes: (group.includes ?? []).map(({ table, ids }) => ({
            table,
            ids: erasure.present(table, ids),
          })),
        }
      : { includes: [] }),
  });

  const worksOf = (
    subject: DisposalSubject,
    cards: readonly string[],
    method: DisposalMethod,
    today: string
  ): Work[] =>
    [
      {
        table: subject.table,
        ids: erasure.present(subject.table, cards),
        action: method,
        valuesOf: subject.anonymize ?? NO_VALUES,
        basis: null,
        until: null,
        includes: [],
      },
      ...(subject.type === person ? consentGroups(cards) : []).map(toWork),
      ...cards.flatMap((id) =>
        (subject.records?.({ id, method, today }) ?? []).map(toWork)
      ),
    ].filter((work) => work.ids.length > 0);

  /** A hold with its sentence; a code of the engine's own brings the sentence with it. */
  const toHold = ({ code, message, until = null, values }: HoldInput): Hold => {
    const template =
      message ??
      (Object.hasOwn(PRIVACY_TEXTS.holds, code)
        ? texts.holds[code as keyof typeof texts.holds]
        : undefined);
    if (template === undefined)
      throw new TypeError(
        `disposal: the hold ${JSON.stringify(code)} needs a message`
      );
    return {
      code,
      message: fillText(template, {
        ...(until === null ? {} : { until: dayInWords(until) }),
        ...values,
      }),
      until,
    };
  };

  /** The hold of a rule whose period still runs for some of the records. */
  const running = (
    code: "not_due" | "legal_retention",
    subject: DisposalSubject,
    rule: RetentionRule,
    ids: readonly string[],
    today: string
  ): HoldInput[] => {
    const ends = retention
      .endsOf(subject, rule, ids)
      .filter((day) => day > today);
    return ends.length === 0
      ? []
      : [{ code, until: latestOf(ends), values: { basis: rule.legalBasis } }];
  };

  const holdsOf = (
    subject: DisposalSubject,
    cards: readonly string[],
    works: readonly Work[],
    method: DisposalMethod,
    reason: DisposalReason,
    today: string
  ): Hold[] => {
    const rule = retention.active(subject.type);
    const own: HoldInput[] =
      rule === undefined ? [] : running("not_due", subject, rule, cards, today);
    // The period is over only for a record it ever ran for.
    if (
      reason === "retention" &&
      (rule === undefined ||
        retention.endsOf(subject, rule, cards).length === 0)
    )
      own.push({ code: "no_rule" });
    // A record of another kind that would go along is kept as long as its own rule says.
    const others = [...subjects.values()].flatMap((other) => {
      const otherRule = retention.active(other.type);
      if (other.type === subject.type || otherRule === undefined) return [];
      const ids = works
        .filter((work) => work.action !== "keep" && work.action !== "detach")
        .flatMap((work) => [work, ...work.includes])
        .filter(({ table }) => table.name === other.table.name)
        .flatMap((group) => group.ids);
      return running("legal_retention", other, otherRule, ids, today);
    });
    const engine = cards
      .flatMap((id) => subject.holds?.({ id, method, today }) ?? [])
      .filter(({ until = null }) => until === null || until > today);
    const holds = [...own, ...others, ...engine].map(toHold);
    // Rows nobody claims are often what such a reason leaves out: it is said alone, and they are
    // looked for once nothing else holds the record.
    return holds.length > 0 ? holds : unclaimedHold(erasure.unclaimed(works));
  };

  /** One hold for every row nobody claims, told in the user's words. */
  const unclaimedHold = (
    found: readonly { readonly table: string; readonly count: number }[]
  ): Hold[] => {
    if (found.length === 0) return [];
    const counts = new Map<string, number>();
    for (const { table, count } of found) {
      const name = options.tableNames?.[table] ?? texts.holds.unnamed;
      counts.set(name, (counts.get(name) ?? 0) + count);
    }
    const records = [...counts]
      .map(([name, count]) =>
        fillText(texts.holds.unclaimedRows, { name, count })
      )
      .join(", ");
    return [
      {
        ...toHold({ code: "unclaimed", values: { records } }),
        tables: found.map(({ table }) => table),
      },
    ];
  };

  /** The rows per table and action, as the plan and the record tell them. */
  const countGroups = (works: readonly Work[]): GroupCount[] => {
    const counts = new Map<string, GroupCount>();
    for (const work of works)
      for (const { table, ids } of [work, ...work.includes]) {
        const { action, basis, until } = work;
        const key = JSON.stringify([table.name, action, basis, until]);
        counts.set(key, {
          table: table.name,
          action,
          rows: (counts.get(key)?.rows ?? 0) + ids.length,
          basis,
          until,
        });
      }
    return [...counts.values()];
  };

  /** What a record's disposal comes to, read now. */
  const assess = (
    subject: DisposalSubject,
    id: string,
    method: DisposalMethod,
    reason: DisposalReason
  ): { plan: DisposalPlan; works: Work[] } => {
    const answer = (
      outcome: DisposalPlan["outcome"],
      holds: Hold[] = [],
      works: Work[] = []
    ) => ({
      plan: {
        subject: subject.type,
        id,
        method,
        outcome,
        holds,
        groups: countGroups(works),
      },
      works,
    });
    const row = stores.destructionItem.list({
      where: "subject_type = ? AND subject_id = ? AND outcome = 'done'",
      params: [subject.type, id],
      orderBy: "settled_at DESC",
      limit: 1,
    })[0] as ItemRow | undefined;
    const live = get<{ updated_at: string }>(
      `SELECT updated_at FROM ${subject.table.name} WHERE id = ?`,
      id
    );
    if (live === undefined)
      return answer(row === undefined ? "missing" : "already");
    // Written again since, an anonymised card holds someone anew; it can still be deleted.
    if (
      row !== undefined &&
      method === "anonymize" &&
      (row.settled_at as string) >= live.updated_at
    )
      return answer("already");
    const today = dayOf();
    const cards = cardsOf(subject.table.name, id);
    const works = worksOf(subject, cards, method, today);
    const holds = holdsOf(subject, cards, works, method, reason, today);
    return answer(holds.length === 0 ? "ready" : "blocked", holds, works);
  };

  type Target = {
    subject: DisposalSubject;
    id: string;
    method: DisposalMethod;
  };

  /** Checks one target; a merged card stands for the one it went into. */
  const readTarget = (
    c: Checker,
    input: unknown,
    prefix: string
  ): Target | null => {
    const given = fieldsOf(input);
    const subject = subjects.get(given.subject as string);
    const id = c.id(`${prefix}id`, given.id);
    if (subject === undefined) {
      c.note(`${prefix}subject`, "invalidChoice");
      return null;
    }
    const method = c.choice(
      `${prefix}method`,
      given.method ?? retention.active(subject.type)?.method ?? "delete",
      DISPOSAL_METHODS
    );
    if (method === "anonymize" && subject.anonymize === undefined)
      c.note(`${prefix}method`, "noAnonymize");
    return id === null || method === null
      ? null
      : { subject, id: mergedId(data, subject.table.name, id), method };
  };

  const plan: DisposalApi["plan"] = (target) => {
    const read = check((c) => ({
      target: readTarget(c, target, ""),
      reason: c.choice(
        "reason",
        fieldsOf(target).reason ?? "request",
        DISPOSAL_REASONS
      ),
    }));
    const { subject, id, method } = read.target as Target;
    return assess(subject, id, method, read.reason as DisposalReason).plan;
  };

  const start: DisposalApi["start"] = (input) =>
    data.transaction(() => {
      const { reason, targets } = check((c) => {
        const given = fieldsOf(input);
        const items = Array.isArray(given.items) ? given.items : [];
        if (items.length === 0) c.note("items", "required");
        if (items.length > LIMITS.items) {
          c.note("items", "tooMany", { max: LIMITS.items });
          return { reason: null, targets: [] };
        }
        const seen = new Set<string>();
        return {
          reason: c.choice("reason", given.reason, DISPOSAL_REASONS),
          targets: items.map((item, index) => {
            const target = readTarget(c, item, `items.${String(index)}.`);
            const key = `${String(target?.subject.type)} ${String(target?.id)}`;
            if (target !== null && seen.has(key))
              c.note(`items.${String(index)}.id`, "itemTwice");
            seen.add(key);
            return target;
          }),
        };
      });
      const { id } = stores.destruction.insert({ reason }) as { id: string };
      for (const { subject, id: subjectId, method } of targets as Target[])
        stores.destructionItem.insert({
          destruction_id: id,
          subject_type: subject.type,
          subject_id: subjectId,
          rule_id: retention.active(subject.type)?.id ?? null,
          method,
        });
      return id;
    });

  const runRow = (id: string): RunRow | undefined =>
    get<RunRow>("SELECT * FROM privacy_destruction WHERE id = ?", id);

  const itemRows = (runId: string): ItemRow[] =>
    all<ItemRow>(
      "SELECT * FROM privacy_destruction_item WHERE destruction_id = ? ORDER BY id",
      runId
    );

  const toRun = (row: RunRow): DisposalRun => ({
    id: row.id,
    reason: row.reason,
    startedAt: row.created_at,
    finishedAt: row.finished_at,
    items: itemRows(row.id).map(toItem),
  });

  /** Carries one pending record out, whole or not at all. */
  const settle = (item: ItemRow, reason: DisposalReason): void =>
    data.transaction(() => {
      const subject = subjects.get(item.subject_type);
      if (subject === undefined)
        throw new TypeError(
          `disposal: the program no longer declares ${item.subject_type}`
        );
      const { plan: found, works } = assess(
        subject,
        item.subject_id,
        item.method,
        reason
      );
      if (found.outcome === "ready")
        erasure.erase(works, texts.reasons[reason]);
      const details: Details = {
        causes: found.holds.map(({ code, until }) => ({ code, until })),
        groups: found.outcome === "ready" ? found.groups : [],
      };
      const store = stores.destructionItem;
      store.link(item.id, "details", JSON.stringify(details));
      store.link(item.id, "settled_at", data.now());
      store.link(
        item.id,
        "outcome",
        found.outcome === "ready" ? "done" : found.outcome
      );
    });

  const carryOn = async (runId: string): Promise<DisposalRun> => {
    const run = runRow(runId) ?? fail("runNotFound");
    if (run.finished_at !== null) return toRun(run);
    const errors: unknown[] = [];
    for (const item of itemRows(runId))
      if (item.outcome === null)
        try {
          settle(item, run.reason);
        } catch (error) {
          // One record's failure does not keep the others; it stays pending.
          errors.push(error);
        }
    const destroyed = itemRows(runId).filter(
      ({ outcome }) => outcome === "done"
    );
    const cleaned = run.cleaned_at ?? "";
    if (destroyed.some((item) => (item.settled_at as string) > cleaned)) {
      const cleanedAt = data.now();
      erasure.cleanFile();
      await options.afterPurge?.({
        runId,
        records: destroyed.map((item) => ({
          subject: item.subject_type,
          id: item.subject_id,
          method: item.method,
        })),
      });
      stores.destruction.link(runId, "cleaned_at", cleanedAt);
    }
    if (errors.length > 0) throw errors[0];
    return data.transaction(() => {
      stores.destruction.link(runId, "finished_at", data.now());
      const finished = toRun(runRow(runId) as RunRow);
      emit({ type: "privacy.disposal.finished", run: finished });
      return finished;
    });
  };

  // Two calls for one run share its work: `afterPurge` never runs twice side by side.
  const underWay = new Map<string, Promise<DisposalRun>>();
  const resume: DisposalApi["resume"] = (runId) => {
    const known = underWay.get(runId);
    if (known !== undefined) return known;
    const work = carryOn(runId).finally(() => underWay.delete(runId));
    underWay.set(runId, work);
    return work;
  };

  const openRuns = (): RunRow[] =>
    all<RunRow>(
      "SELECT * FROM privacy_destruction WHERE finished_at IS NULL ORDER BY created_at, id"
    );

  return {
    due: retention.due,
    plan,
    start,
    resume,
    execute: async (input) => resume(start(input)),
    resumeAll: async () => {
      const finished: DisposalRun[] = [];
      for (const { id } of openRuns()) finished.push(await resume(id));
      return finished;
    },
    get: (runId) => {
      const row = runRow(runId);
      return row === undefined ? null : toRun(row);
    },
    runs: ({ limit = 100, offset = 0 } = {}) => {
      check((c) => {
        c.whole("limit", limit, { max: LIMITS.page });
        c.whole("offset", offset, { min: 0, max: Number.MAX_SAFE_INTEGER });
      });
      return all<RunRow>(
        "SELECT * FROM privacy_destruction ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?",
        limit,
        offset
      ).map((row) => {
        const { items, ...run } = toRun(row);
        const count = (outcome: DisposalOutcome | null): number =>
          items.filter((item) => item.outcome === outcome).length;
        return {
          ...run,
          counts: {
            ...(Object.fromEntries(
              DISPOSAL_OUTCOMES.map((outcome) => [outcome, count(outcome)])
            ) as Record<DisposalOutcome, number>),
            pending: count(null),
          },
        };
      });
    },
    status: () => {
      const last = get<{ at: string | null }>(
        "SELECT MAX(finished_at) AS at FROM privacy_destruction WHERE reason = 'retention'"
      )?.at as string | null;
      const { items } = retention.due({ limit: LIMITS.items });
      const oldest = items[0];
      return {
        lastRunAt: last,
        nextDueBy: last === null ? null : addMonths(dayOf(last), interval),
        overdue:
          oldest !== undefined && addMonths(oldest.dueOn, interval) < dayOf(),
        dueCount: items.length,
        unfinished: openRuns().length,
      };
    },
  };
};

export { createDisposal };
