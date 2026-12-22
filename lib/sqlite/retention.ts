import { isCalendarDate } from "@handijitcom/data";
import { fixedId } from "@handijitcom/data/sqlite";
import { addDays } from "@handijitcom/date";

import {
  cleanText,
  COUNT_FROM,
  DISPOSAL_METHODS,
  fieldsOf,
  LIMITS,
  RETENTION_UNITS,
  retentionCutoff,
  retentionEnd,
} from "@handijitcom/domain-privacy";
import type {
  CountFrom,
  DisposalAnchor,
  DisposalApi,
  DisposalMethod,
  DisposalSubject,
  DueRecord,
  RetentionApi,
  RetentionRule,
  RetentionUnit,
} from "@handijitcom/domain-privacy";

import type { Context } from "./context";
import { anchorOf, nameOf } from "./subjects";

type RuleRow = {
  id: string;
  version: number;
  subject_type: string;
  anchor: string;
  period: number;
  unit: RetentionUnit;
  count_from: CountFrom;
  method: DisposalMethod;
  legal_basis: string;
  note: string | null;
  active: number;
};

const toRule = (row: RuleRow): RetentionRule => ({
  id: row.id,
  version: row.version,
  subject: row.subject_type,
  anchor: row.anchor,
  period: row.period,
  unit: row.unit,
  countFrom: row.count_from,
  method: row.method,
  legalBasis: row.legal_basis,
  note: row.note,
  active: row.active === 1,
});

/** What the disposal reads of the rules. */
type RetentionReads = {
  readonly api: RetentionApi;
  readonly due: DisposalApi["due"];
  /** The active rule of a kind, when its anchor is still there. */
  readonly active: (subject: string) => RetentionRule | undefined;
  /** The first day each record may go under the rule; a record without an anchor has none. */
  readonly endsOf: (
    subject: DisposalSubject,
    rule: RetentionRule,
    ids: readonly string[]
  ) => string[];
};

const createRetention = (
  context: Context,
  subjects: ReadonlyMap<string, DisposalSubject>
): RetentionReads => {
  const { stores, data, all, get, check, dayOf, dayStart, emit, fail } =
    context;

  const ruleOf = (subject: string): RetentionRule | undefined => {
    const row = get<RuleRow>(
      "SELECT * FROM privacy_retention_rule WHERE subject_type = ? AND deleted_at IS NULL",
      subject
    );
    return row === undefined ? undefined : toRule(row);
  };

  const active: RetentionReads["active"] = (subject) => {
    const rule = ruleOf(subject);
    const known = subjects.get(subject);
    return rule?.active === true &&
      known !== undefined &&
      anchorOf(known, rule.anchor) !== undefined
      ? rule
      : undefined;
  };

  const dayOfAnchor = (value: string): string =>
    value.length === 10 ? value : dayOf(value);

  const save: RetentionApi["save"] = (input) =>
    data.transaction(() => {
      const given = fieldsOf(input);
      const checked = check((c) => {
        const subject = subjects.get(given.subject as string);
        if (subject === undefined) c.note("subject", "invalidChoice");
        else if (anchorOf(subject, String(given.anchor)) === undefined)
          c.note("anchor", "invalidChoice");
        const unit = c.choice("unit", given.unit, RETENTION_UNITS);
        const method = c.choice("method", given.method, DISPOSAL_METHODS);
        if (method === "anonymize" && subject?.anonymize === undefined)
          c.note("method", "noAnonymize");
        if (given.active !== undefined && typeof given.active !== "boolean")
          c.note("active", "invalidChoice");
        return {
          subject_type: given.subject as string,
          anchor: given.anchor as string,
          period: c.whole("period", given.period, {
            max: LIMITS.period[unit ?? "day"],
          }),
          unit,
          count_from: c.choice(
            "countFrom",
            given.countFrom ?? "anchor",
            COUNT_FROM
          ),
          method,
          legal_basis: c.text("legalBasis", given.legalBasis, {
            max: LIMITS.legalBasis,
            required: "legalBasis",
          }),
          note: c.text("note", given.note, { max: LIMITS.note }),
          active: given.active ?? true,
        };
      });
      const id = fixedId("privacy_retention_rule", checked.subject_type);
      const known = stores.rule.get(id, { deleted: true }) as
        { version: number; deleted_at: string | null } | undefined;
      let row: unknown;
      if (known === undefined) row = stores.rule.insert({ id, ...checked });
      else {
        // A removed rule is set again under its fixed id; a live one needs the version the user
        // read, and none given is a conflict.
        const version =
          known.deleted_at === null
            ? ((given.version as number | undefined) ?? known.version + 1)
            : (stores.rule.restore(id, known.version).version as number);
        row = stores.rule.update(id, version, checked);
      }
      const rule = toRule(row as RuleRow);
      emit({ type: "privacy.retention.saved", rule });
      return rule;
    });

  /** How a rule's due records are found: the anchor in SQL and the bound it must keep. */
  const boundOf = (
    anchor: DisposalAnchor,
    rule: RetentionRule,
    day: string
  ) => {
    const cutoff = retentionCutoff(day, rule);
    return anchor.type === "date"
      ? { where: `(${anchor.sql}) <= ?`, value: cutoff }
      : {
          where: `(${anchor.sql}) < ?`,
          value: dayStart(addDays(cutoff, 1)),
        };
  };

  const due: DisposalApi["due"] = ({ subject, on, limit = 500 } = {}) => {
    check((c) => {
      if (subject !== undefined && !subjects.has(subject))
        c.note("subject", "invalidChoice");
      if (on !== undefined && !isCalendarDate(on)) c.note("on", "invalidDate");
      c.whole("limit", limit, { max: LIMITS.items });
    });
    const day = on ?? dayOf();
    const found: DueRecord[] = [];
    for (const known of subjects.values()) {
      const rule = active(known.type);
      if (rule === undefined || (subject ?? known.type) !== known.type)
        continue;
      const anchor = anchorOf(known, rule.anchor) as DisposalAnchor;
      const { where, value } = boundOf(anchor, rule, day);
      const table = nameOf(known.table);
      // Not a card merged into another (it goes with that one), nor one anonymised already and
      // not written since.
      for (const row of all<{ id: string; anchor: string }>(
        `SELECT t.id AS id, (${anchor.sql}) AS anchor FROM ${table} t
          WHERE ${where}
            AND NOT EXISTS (SELECT 1 FROM data_merge_map m
              WHERE m.table_name = ? AND m.old_id = t.id AND m.deleted_at IS NULL)
            AND NOT EXISTS (SELECT 1 FROM privacy_destruction_item i
              WHERE i.subject_type = ? AND i.subject_id = t.id AND i.outcome = 'done'
                AND i.settled_at >= t.updated_at)
          ORDER BY anchor, t.id LIMIT ?`,
        value,
        known.table.name,
        known.type,
        limit + 1
      )) {
        const from = dayOfAnchor(row.anchor);
        found.push({
          subject: known.type,
          id: row.id,
          ruleId: rule.id,
          method: rule.method,
          anchor: from,
          dueOn: retentionEnd(from, rule),
        });
      }
    }
    const place = (record: DueRecord): string => `${record.dueOn} ${record.id}`;
    found.sort((a, b) => (place(a) < place(b) ? -1 : 1));
    return { items: found.slice(0, limit), more: found.length > limit };
  };

  return {
    active,
    due,
    endsOf: (subject, rule, ids) => {
      const { sql } = anchorOf(subject, rule.anchor) as DisposalAnchor;
      return all<{ anchor: string | null }>(
        `SELECT (${sql}) AS anchor FROM ${nameOf(subject.table)} t
          WHERE t.id IN (SELECT value FROM json_each(?))`,
        JSON.stringify(ids)
      ).flatMap(({ anchor }) =>
        anchor === null ? [] : [retentionEnd(dayOfAnchor(anchor), rule)]
      );
    },
    api: {
      save,
      get: (subject) => ruleOf(String(cleanText(subject))) ?? null,
      list: () =>
        all<RuleRow>(
          "SELECT * FROM privacy_retention_rule WHERE deleted_at IS NULL ORDER BY subject_type"
        ).map(toRule),
      remove: (subject, version) =>
        data.transaction(() => {
          const rule =
            ruleOf(String(cleanText(subject))) ?? fail("ruleNotFound");
          stores.rule.remove(rule.id, version);
          emit({ type: "privacy.retention.removed", rule });
          return rule;
        }),
    },
  };
};

export { createRetention };
export type { RetentionReads };
