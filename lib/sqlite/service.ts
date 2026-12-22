import type { DataContext } from "@handijitcom/data/sqlite";

import type {
  ConsentsApi,
  DisposalApi,
  NoticesApi,
  RetentionApi,
} from "@handijitcom/domain-privacy";

import { createConsents } from "./consents";
import { createContext } from "./context";
import type { PrivacyServiceOptions } from "./context";
import { createDisposal } from "./disposal";
import { createNoticeReads, createNotices } from "./notices";
import { createRetention } from "./retention";
import { readSubjects } from "./subjects";

/** Consent and destruction over one file (`createPrivacyService`). */
type PrivacyService = {
  readonly notices: NoticesApi;
  readonly consents: ConsentsApi;
  readonly retention: RetentionApi;
  readonly disposal: DisposalApi;
};

/**
 * The service over the host's data context (the data process), `migratePrivacySchema` having
 * run. Every write is journaled by data and runs in one transaction; only a disposal run spans
 * several, one per record, and can be carried on (`disposal.resume`). Make one service per open
 * file.
 */
const createPrivacyService = (
  data: DataContext,
  options: PrivacyServiceOptions = {}
): PrivacyService => {
  const context = createContext(data, options);
  const subjects = readSubjects(options.subjects ?? []);
  const reads = createNoticeReads(context);
  const retention = createRetention(context, subjects);
  return {
    notices: createNotices(context, reads),
    consents: createConsents(context, reads),
    retention: retention.api,
    disposal: createDisposal(context, subjects, retention),
  };
};

export { createPrivacyService };
export type { PrivacyService };
