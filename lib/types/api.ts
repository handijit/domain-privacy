import type { TableDefinition } from "@handijitcom/data";

import type {
  ConsentChannel,
  ConsentRecord,
  ConsentState,
  ConsentStatus,
  CountFrom,
  Decision,
  DisposalMethod,
  DisposalPlan,
  DisposalReason,
  DisposalRun,
  DisposalRunSummary,
  DisposalStatus,
  DueList,
  Notice,
  NoticeKind,
  NoticeRevision,
  RetentionRule,
  RetentionUnit,
} from "./model";

type PublishOptions = {
  /** Default `DEFAULT_NOTICE_CODE` (`kvkk`). */
  code?: string;
  /** Fixed by the first wording; default `notice`. */
  kind?: NoticeKind;
  /** Its name on screens; default the code. */
  title?: string;
  /** Default `tr`. */
  language?: string;
  /** The day the wording comes into force; default today, never before the last wording's. */
  effectiveOn?: string;
  /** What changed. */
  note?: string | null;
};

type PublishOutcome = {
  readonly notice: Notice;
  /** The new wording, or the last one when the text did not change. */
  readonly revision: NoticeRevision;
  /** False when nothing was written. */
  readonly created: boolean;
};

/** The privacy notices and explicit consent texts. */
type NoticesApi = {
  /** Publishes a text as a new wording; the last wording's own text again writes nothing. */
  readonly publish: (text: string, options?: PublishOptions) => PublishOutcome;
  /** By code or id; null when there is none. */
  readonly get: (notice: string) => Notice | null;
  readonly list: (options?: { kind?: NoticeKind }) => Notice[];
  /** Newest first; empty for an unknown notice. */
  readonly revisions: (notice: string) => NoticeRevision[];
  readonly revision: (id: string) => NoticeRevision | null;
};

type RepresentativeInput = {
  contactId?: string | null;
  name?: string | null;
  relation?: string | null;
};

type AnswerInput = {
  /** The person (`party_contact`). */
  contactId: string;
  channel: ConsentChannel;
  /** When: an ISO instant or a calendar day, not in the future; default now. */
  at?: string;
  /** Who answered for them. */
  givenBy?: RepresentativeInput | null;
  /** The content hash (SHA-256 hex) of the form kept as proof. */
  evidenceHash?: string | null;
  note?: string | null;
};

type ConsentInput = AnswerInput & {
  /** The wording they saw (`NoticeRevision.id`). */
  revisionId: string;
  /** Default `acknowledged` for a notice, `given` for a consent. */
  decision?: Decision;
};

type WithdrawInput = AnswerInput & {
  /** The consent text's code or id. */
  notice: string;
};

type LatestQuery = {
  /** One notice only, by code or id. */
  notice?: string;
  decision?: ConsentStatus;
  /** True: on the wording in force; false: on an older one. */
  current?: boolean;
  /** Default 100, at most `LIMITS.page`. */
  limit?: number;
  offset?: number;
};

/** The people's decisions. */
type ConsentsApi = {
  /** Records that a person was informed, or gave, refused or withdrew a consent. */
  readonly record: (input: ConsentInput) => ConsentRecord;
  /** Withdraws a consent, on the wording it was given on. */
  readonly withdraw: (input: WithdrawInput) => ConsentRecord;
  /** Where a person stands on one notice; null for an unknown notice. */
  readonly state: (contactId: string, notice: string) => ConsentState | null;
  /** On every notice, by code, the ones never answered too. */
  readonly states: (contactId: string) => ConsentState[];
  /** Whether their latest decision stands; with `current`, only on the wording in force. */
  readonly has: (
    contactId: string,
    notice: string,
    options?: { current?: boolean }
  ) => boolean;
  /** Newest first; one notice only with `notice`. */
  readonly history: (contactId: string, notice?: string) => ConsentRecord[];
  /** Everyone's latest decision per notice, newest first, filtered: the records list. */
  readonly latest: (query?: LatestQuery) => {
    readonly items: ConsentRecord[];
    readonly total: number;
  };
  /** Splits people by `has`, in one query: `denied` with `current` is who must be asked. */
  readonly filter: (
    notice: string,
    contactIds: readonly string[],
    options?: { current?: boolean }
  ) => { readonly allowed: string[]; readonly denied: string[] };
  /**
   * Moves a merged card's decisions to the card that stays, also the ones it gave for others.
   * Where the two cards disagreed (one stands, the other is withdrawn, refused or lapsed) and
   * the merged history would end on the standing one, a `lapsed` row is added: a withdrawn
   * consent never comes back by a merge. Answers the rows moved and the codes that lapsed.
   */
  readonly moveContact: (
    fromId: string,
    toId: string,
    reason?: string | null
  ) => { readonly moved: number; readonly lapsed: string[] };
};

type RetentionInput = {
  /** A `DisposalSubject.type`. */
  subject: string;
  anchor: string;
  period: number;
  unit: RetentionUnit;
  countFrom?: CountFrom;
  method: DisposalMethod;
  legalBasis: string;
  note?: string | null;
  /** Default true. */
  active?: boolean;
  /** The rule's version when changing it. */
  version?: number;
};

/** The retention rules, one per kind of record. None is there until the user sets it. */
type RetentionApi = {
  readonly save: (input: RetentionInput) => RetentionRule;
  readonly get: (subject: string) => RetentionRule | null;
  readonly list: () => RetentionRule[];
  readonly remove: (subject: string, version: number) => RetentionRule;
};

type DisposalTarget = {
  subject: string;
  id: string;
  /** Default the rule's method, else `delete`. */
  method?: DisposalMethod;
};

type DisposalInput = {
  items: readonly DisposalTarget[];
  /**
   * `retention`: each record's period must be over. `request`: the person asked; a rule still
   * running holds the record too, with its basis (regulation article 12(1)(c)).
   */
  reason: DisposalReason;
};

/** The destruction list, the disposal and its records. */
type DisposalApi = {
  /** The records whose period is over, oldest first; `on` previews a later day. */
  readonly due: (options?: {
    subject?: string;
    on?: string;
    /** Default 500, at most `LIMITS.items`. */
    limit?: number;
  }) => DueList;
  /** What destroying a record would do and what holds it back; writes nothing. */
  readonly plan: (
    target: DisposalTarget & { reason?: DisposalReason }
  ) => DisposalPlan;
  /** Writes the run and its pending records, destroying nothing yet; answers its id. */
  readonly start: (input: DisposalInput) => string;
  /**
   * Carries a run on from where it stopped: each pending record in its own transaction, then the
   * traces in the file, then `afterPurge`. A finished run is answered as it is. When a step
   * fails the run stays unfinished and the first error is thrown.
   */
  readonly resume: (runId: string) => Promise<DisposalRun>;
  /** `start` and `resume`. */
  readonly execute: (input: DisposalInput) => Promise<DisposalRun>;
  /** Finishes every run that was cut short, oldest first: call it when the file opens. */
  readonly resumeAll: () => Promise<DisposalRun[]>;
  readonly get: (runId: string) => DisposalRun | null;
  /** Newest first. */
  readonly runs: (options?: {
    limit?: number;
    offset?: number;
  }) => DisposalRunSummary[];
  readonly status: () => DisposalStatus;
};

/** Values an anonymised row gets; null empties a column. */
type ReplacementValues = Readonly<Record<string, string | number | null>>;

/** Rows of one table that belong to the record being destroyed, and what becomes of them. */
type DisposalGroup = {
  readonly table: TableDefinition;
  /** Their keys, the soft-deleted rows included. */
  readonly ids: readonly string[];
} & (
  | { readonly action: "delete" }
  /** The row stays without its personal values; its earlier journal entries lose theirs. */
  | { readonly action: "anonymize"; readonly values: ReplacementValues }
  /**
   * The row must be kept as it is (an invoice) and only its bond with the person is cut: `values`
   * are the bond columns.
   */
  | {
      readonly action: "detach";
      readonly values: ReplacementValues;
      readonly basis: string;
      readonly until?: string | null;
    }
  /** The row stays untouched: it names nobody, or a law keeps it. */
  | {
      readonly action: "keep";
      readonly basis?: string | null;
      readonly until?: string | null;
    }
  /**
   * The owning package destroys the row itself (domain-attachment's `disposeDocument`), with the
   * rows in `includes`; the disposal checks that they and their journal values are gone.
   */
  | {
      readonly action: "owner";
      readonly dispose: (id: string, reason: string) => void;
      readonly includes?: readonly {
        readonly table: TableDefinition;
        readonly ids: readonly string[];
      }[];
    }
);

/** What the engine's ports are asked about. */
type DisposalQuestion = {
  readonly id: string;
  readonly method: DisposalMethod;
  /** The company's day. */
  readonly today: string;
};

/** A hold as the engine reports it. */
type HoldInput = {
  /** `open_balance`, `legal_retention` (`PRIVACY_TEXTS.holds`), or the engine's own code. */
  readonly code: string;
  /** The sentence; needed for a code of the engine's own. */
  readonly message?: string;
  /** The first day it no longer holds (`retentionEnd`); a day reached holds nothing. */
  readonly until?: string | null;
  /** Fills the sentence's marks (`amount`, `basis`). */
  readonly values?: Readonly<Record<string, string | number>>;
};

/** A date the retention can run from that is no column of the table (the last visit). */
type DisposalAnchor = {
  /** An SQL expression over the record's row, `t`. */
  readonly sql: string;
  readonly type: "date" | "instant";
};

/** A kind of record that can be destroyed, as the engine declares it. */
type DisposalSubject = {
  /** `<package>.<entity>` (ORTAK §2): `party.contact`. */
  readonly type: string;
  readonly table: TableDefinition;
  /** The values an anonymised record gets; without it the record can only be deleted. */
  readonly anonymize?: (id: string) => ReplacementValues;
  readonly anchors?: Readonly<Record<string, DisposalAnchor>>;
  /**
   * Every other row that belongs to the record or points at it. A row that points at it and is
   * not named here holds the disposal (`unclaimed`): nothing is left behind or lost unseen.
   */
  readonly records?: (question: DisposalQuestion) => readonly DisposalGroup[];
  /** What keeps the record from being destroyed now. */
  readonly holds?: (question: DisposalQuestion) => readonly HoldInput[];
};

/** What `afterPurge` is told. */
type PurgeReport = {
  readonly runId: string;
  /** Every record the run has destroyed so far. */
  readonly records: readonly {
    readonly subject: string;
    readonly id: string;
    readonly method: DisposalMethod;
  }[];
};

/** A row leaving or changing in a search index the program keeps itself. */
type IndexedRow = {
  readonly table: string;
  readonly id: string;
  readonly rowid: number;
};

/** Told of every write inside its transaction. */
type PrivacyEvent =
  | { readonly type: "privacy.notice.published"; revision: NoticeRevision }
  | { readonly type: "privacy.consent.recorded"; consent: ConsentRecord }
  | { readonly type: "privacy.retention.saved"; rule: RetentionRule }
  | { readonly type: "privacy.retention.removed"; rule: RetentionRule }
  | { readonly type: "privacy.disposal.finished"; run: DisposalRun };

export type {
  AnswerInput,
  ConsentInput,
  ConsentsApi,
  DisposalAnchor,
  DisposalApi,
  DisposalGroup,
  DisposalInput,
  DisposalQuestion,
  DisposalSubject,
  DisposalTarget,
  HoldInput,
  IndexedRow,
  LatestQuery,
  NoticesApi,
  PrivacyEvent,
  PublishOptions,
  PublishOutcome,
  PurgeReport,
  ReplacementValues,
  RepresentativeInput,
  RetentionApi,
  RetentionInput,
  WithdrawInput,
};
