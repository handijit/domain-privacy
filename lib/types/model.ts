import type {
  CONSENT_CHANNELS,
  CONSENT_STATES,
  COUNT_FROM,
  DECISIONS,
  DISPOSAL_METHODS,
  DISPOSAL_OUTCOMES,
  DISPOSAL_REASONS,
  GROUP_ACTIONS,
  NOTICE_KINDS,
  RETENTION_UNITS,
} from "../shared/constants";

type NoticeKind = (typeof NOTICE_KINDS)[number];
type Decision = (typeof DECISIONS)[number];
type ConsentStatus = (typeof CONSENT_STATES)[number];
type ConsentChannel = (typeof CONSENT_CHANNELS)[number];
type RetentionUnit = (typeof RETENTION_UNITS)[number];
type CountFrom = (typeof COUNT_FROM)[number];
type DisposalMethod = (typeof DISPOSAL_METHODS)[number];
type DisposalReason = (typeof DISPOSAL_REASONS)[number];
type DisposalOutcome = (typeof DISPOSAL_OUTCOMES)[number];
type GroupAction = (typeof GROUP_ACTIONS)[number];

/** One published wording of a notice; never changed after it is written. */
type NoticeRevision = {
  readonly id: string;
  readonly noticeId: string;
  readonly code: string;
  readonly kind: NoticeKind;
  /** 1 for the first wording, then one more each time the text changes. */
  readonly revision: number;
  readonly text: string;
  /** SHA-256 of the text (hex): what proves which wording a person saw. */
  readonly textHash: string;
  /** The day it comes into force (`YYYY-MM-DD`). */
  readonly effectiveOn: string;
  /** What changed in this wording. */
  readonly note: string | null;
  readonly publishedAt: string;
};

/** A privacy notice or an explicit consent text by its code. */
type Notice = {
  readonly id: string;
  readonly version: number;
  /** The program's name for it (`kvkk`, `photo`); unique, fixed. */
  readonly code: string;
  readonly kind: NoticeKind;
  readonly title: string;
  /** The text's language (`tr`, `en`). */
  readonly language: string;
  /** The wording in force today; null while the first one is still ahead. */
  readonly current: NoticeRevision | null;
  /** How many wordings it has, the ones still ahead included. */
  readonly revisions: number;
};

/** Someone who answered for the person (a parent for a child, a guardian). */
type Representative = {
  /** Their card (`party_contact`), or null when only a name was written. */
  readonly contactId: string | null;
  readonly name: string | null;
  /** Their relation to the person ("anne", "vasi"). */
  readonly relation: string | null;
};

/** One decision of a person on one wording. */
type ConsentRecord = {
  readonly id: string;
  readonly contactId: string;
  readonly noticeId: string;
  readonly code: string;
  readonly kind: NoticeKind;
  readonly revisionId: string;
  readonly revision: number;
  readonly decision: ConsentStatus;
  /** Null only for `lapsed`, which no person answered. */
  readonly channel: ConsentChannel | null;
  /** When the person was informed or answered (it may be before it was recorded). */
  readonly decidedAt: string;
  readonly givenBy: Representative | null;
  /** The content hash (SHA-256) of the scanned or signed form kept as proof. */
  readonly evidenceHash: string | null;
  readonly note: string | null;
  readonly recordedAt: string;
};

/** Where a person stands on one notice: their latest decision. */
type ConsentState = {
  readonly noticeId: string;
  readonly code: string;
  readonly kind: NoticeKind;
  readonly title: string;
  /** Null when the person never answered. */
  readonly latest: ConsentRecord | null;
  /** Informed of the notice, or the consent given and not withdrawn, refused or lapsed since. */
  readonly valid: boolean;
  /** Whether that decision is on the wording in force; false: the person is to be asked again. */
  readonly current: boolean;
};

/** How long, and from when. */
type RetentionPeriod = {
  readonly period: number;
  readonly unit: RetentionUnit;
  /** Default `anchor`. */
  readonly countFrom?: CountFrom;
};

/** How long a kind of record is kept, and how it is destroyed after. */
type RetentionRule = Required<RetentionPeriod> & {
  readonly id: string;
  readonly version: number;
  /** The kind of record (`DisposalSubject.type`). */
  readonly subject: string;
  /** The date the period runs from: a column of the record's table or a named anchor. */
  readonly anchor: string;
  /** The method a run uses unless the user picks another. */
  readonly method: DisposalMethod;
  /** Why the period is what it is, in the user's words (a law and article, a policy). */
  readonly legalBasis: string;
  readonly note: string | null;
  readonly active: boolean;
};

/** A record whose retention period is over: one line of the "İmha bekleyenler" list. */
type DueRecord = {
  readonly subject: string;
  readonly id: string;
  readonly ruleId: string;
  readonly method: DisposalMethod;
  /** The day the period ran from, and the first day it may be destroyed. */
  readonly anchor: string;
  readonly dueOn: string;
};

type DueList = {
  readonly items: readonly DueRecord[];
  /** Whether more are due than `limit` let through. */
  readonly more: boolean;
};

/** Something that keeps a record from being destroyed now, with the sentence the user reads. */
type Hold = {
  readonly code: string;
  readonly message: string;
  /** The first day it no longer holds, when known. */
  readonly until: string | null;
  /** `unclaimed`: the tables of the rows nobody claims, for the program's developer. */
  readonly tables?: readonly string[];
};

/** What a disposal does to one table's rows. */
type GroupCount = {
  readonly table: string;
  readonly action: GroupAction;
  readonly rows: number;
  /** For rows that stay (`detach`, `keep`): the legal ground and the last day, as the engine gave. */
  readonly basis: string | null;
  readonly until: string | null;
};

/** What destroying a record would do: shown before the user confirms. Holds no personal data. */
type DisposalPlan = {
  readonly subject: string;
  readonly id: string;
  readonly method: DisposalMethod;
  readonly outcome: "ready" | Exclude<DisposalOutcome, "done">;
  /** What holds it back; empty when it can be destroyed. */
  readonly holds: readonly Hold[];
  readonly groups: readonly GroupCount[];
};

/** One record of a run, as recorded (no personal data). */
type DisposalItem = {
  readonly subject: string;
  readonly id: string;
  readonly method: DisposalMethod;
  readonly ruleId: string | null;
  /** Null while the run has not reached it. */
  readonly outcome: DisposalOutcome | null;
  /** What held it back: codes and days, never a sentence. */
  readonly causes: readonly Pick<Hold, "code" | "until">[];
  readonly groups: readonly GroupCount[];
  readonly settledAt: string | null;
};

/** A destruction record (imha tutanağı): when, why and what happened to each record. */
type DisposalRun = {
  readonly id: string;
  readonly reason: DisposalReason;
  readonly startedAt: string;
  /** Null while it is unfinished: records wait, or what they left on the disk does. */
  readonly finishedAt: string | null;
  readonly items: readonly DisposalItem[];
};

type DisposalRunSummary = Omit<DisposalRun, "items"> & {
  readonly counts: Readonly<Record<DisposalOutcome | "pending", number>>;
};

/** Where periodic destruction stands. */
type DisposalStatus = {
  /** When the last retention run finished; null before the first. */
  readonly lastRunAt: string | null;
  /** The day the next one is due by: the last one plus the interval. */
  readonly nextDueBy: string | null;
  /** Whether a record has waited past the interval since its period ended. */
  readonly overdue: boolean;
  /** How many records are due today (up to `LIMITS.items`). */
  readonly dueCount: number;
  /** Runs that were cut short: `disposal.resumeAll()` finishes them. */
  readonly unfinished: number;
};

export type {
  ConsentChannel,
  ConsentRecord,
  ConsentState,
  ConsentStatus,
  CountFrom,
  Decision,
  DisposalItem,
  DisposalMethod,
  DisposalOutcome,
  DisposalPlan,
  DisposalReason,
  DisposalRun,
  DisposalRunSummary,
  DisposalStatus,
  DueList,
  DueRecord,
  GroupAction,
  GroupCount,
  Hold,
  Notice,
  NoticeKind,
  NoticeRevision,
  Representative,
  RetentionPeriod,
  RetentionRule,
  RetentionUnit,
};
