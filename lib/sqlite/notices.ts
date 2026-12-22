import { isId } from "@handijitcom/data";
import { fixedId, sha256Hex } from "@handijitcom/data/sqlite";

import {
  dayInWords,
  DEFAULT_NOTICE_CODE,
  isNoticeCode,
  LIMITS,
  NOTICE_KINDS,
} from "@handijitcom/domain-privacy";
import type {
  Notice,
  NoticeKind,
  NoticeRevision,
  NoticesApi,
  PublishOptions,
} from "@handijitcom/domain-privacy";

import type { Context } from "./context";

type NoticeRow = {
  id: string;
  version: number;
  code: string;
  kind: NoticeKind;
  title: string;
  language: string;
};

type RevisionRow = {
  id: string;
  notice_id: string;
  revision: number;
  text: string;
  text_hash: string;
  effective_on: string;
  note: string | null;
  created_at: string;
};

/** What the other parts read notices through. */
type NoticeReads = {
  readonly notice: (codeOrId: unknown) => NoticeRow | undefined;
  readonly all: () => NoticeRow[];
  readonly revision: (id: unknown) => RevisionRow | undefined;
  /** The wording in force on a day (default today). */
  readonly current: (noticeId: string) => RevisionRow | undefined;
};

const createNoticeReads = ({ get, all, dayOf }: Context): NoticeReads => ({
  notice: (codeOrId) =>
    isId(codeOrId) || isNoticeCode(codeOrId)
      ? get<NoticeRow>(
          "SELECT * FROM privacy_notice WHERE (id = ? OR code = ?) AND deleted_at IS NULL",
          codeOrId,
          codeOrId
        )
      : undefined,
  all: () =>
    all<NoticeRow>(
      "SELECT * FROM privacy_notice WHERE deleted_at IS NULL ORDER BY code"
    ),
  revision: (id) =>
    isId(id)
      ? get<RevisionRow>(
          "SELECT * FROM privacy_notice_revision WHERE id = ?",
          id
        )
      : undefined,
  current: (noticeId) =>
    get<RevisionRow>(
      `SELECT * FROM privacy_notice_revision WHERE notice_id = ? AND effective_on <= ?
        ORDER BY revision DESC, id DESC LIMIT 1`,
      noticeId,
      dayOf()
    ),
});

const createNotices = (context: Context, reads: NoticeReads): NoticesApi => {
  const { data, texts, stores, all, check, dayOf, emit, fail } = context;

  const toRevision = (row: RevisionRow, notice: NoticeRow): NoticeRevision => ({
    id: row.id,
    noticeId: notice.id,
    code: notice.code,
    kind: notice.kind,
    revision: row.revision,
    text: row.text,
    textHash: row.text_hash,
    effectiveOn: row.effective_on,
    note: row.note,
    publishedAt: row.created_at,
  });

  const revisionRows = (noticeId: string): RevisionRow[] =>
    all<RevisionRow>(
      "SELECT * FROM privacy_notice_revision WHERE notice_id = ? ORDER BY revision DESC, id DESC",
      noticeId
    );

  const toNotice = (row: NoticeRow): Notice => {
    const current = reads.current(row.id);
    return {
      id: row.id,
      version: row.version,
      code: row.code,
      kind: row.kind,
      title: row.title,
      language: row.language,
      current: current === undefined ? null : toRevision(current, row),
      revisions: revisionRows(row.id).length,
    };
  };

  const publish = (text: string, options: PublishOptions = {}) =>
    data.transaction(() => {
      const today = dayOf();
      const given = check((c) => ({
        text: c.text("text", text, {
          max: LIMITS.text,
          required: "required",
        }) as string,
        code: c.code("code", options.code ?? DEFAULT_NOTICE_CODE) as string,
        kind:
          options.kind === undefined
            ? null
            : c.choice("kind", options.kind, NOTICE_KINDS),
        title: c.text("title", options.title, { max: LIMITS.title }),
        language:
          options.language === undefined
            ? null
            : c.language("language", options.language),
        effectiveOn: c.day(
          "effectiveOn",
          options.effectiveOn ?? today
        ) as string,
        note: c.text("note", options.note, { max: LIMITS.note }),
      }));
      const id = fixedId("privacy_notice", given.code);
      const known = stores.notice.get(id) as NoticeRow | undefined;
      if (
        known !== undefined &&
        given.kind !== null &&
        known.kind !== given.kind
      )
        fail("kindFixed", { kind: texts.kinds[known.kind] });
      const notice = (known === undefined
        ? stores.notice.insert({
            id,
            code: given.code,
            kind: given.kind ?? "notice",
            title: given.title ?? given.code,
            language: given.language ?? "tr",
          })
        : stores.notice.update(id, known.version, {
            title: given.title ?? known.title,
            language: given.language ?? known.language,
          })) as unknown as NoticeRow;
      const hash = sha256Hex(given.text);
      const last = revisionRows(id)[0];
      if (last !== undefined && last.text_hash === hash)
        return {
          notice: toNotice(notice),
          revision: toRevision(last, notice),
          created: false,
        };
      if (last !== undefined && given.effectiveOn < last.effective_on)
        // The default is today, so a wording still ahead pushes the next one behind it.
        check((c) =>
          c.note("effectiveOn", "effectiveBeforeLast", {
            date: dayInWords(last.effective_on),
          })
        );
      const revision = toRevision(
        stores.revision.insert({
          notice_id: id,
          revision: (last?.revision ?? 0) + 1,
          text: given.text,
          text_hash: hash,
          effective_on: given.effectiveOn,
          note: given.note,
        }) as unknown as RevisionRow,
        notice
      );
      emit({ type: "privacy.notice.published", revision });
      return { notice: toNotice(notice), revision, created: true };
    });

  return {
    publish,
    get: (notice) => {
      const row = reads.notice(notice);
      return row === undefined ? null : toNotice(row);
    },
    list: ({ kind } = {}) =>
      reads
        .all()
        .filter((row) => kind === undefined || row.kind === kind)
        .map(toNotice),
    revisions: (notice) => {
      const row = reads.notice(notice);
      return row === undefined
        ? []
        : revisionRows(row.id).map((revision) => toRevision(revision, row));
    },
    revision: (id) => {
      const row = reads.revision(id);
      return row === undefined
        ? null
        : toRevision(row, reads.notice(row.notice_id) as NoticeRow);
    },
  };
};

export { createNoticeReads, createNotices };
export type { NoticeReads, NoticeRow, RevisionRow };
