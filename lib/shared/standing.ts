import type { ConsentStatus } from "../types/model";

/** Whether a latest decision stands: informed of a notice, or a consent given. */
const isStanding = (decision: ConsentStatus): boolean =>
  decision === "acknowledged" || decision === "given";

export { isStanding };
