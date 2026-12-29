/**
 * The CSP's default wait between two sends of a code, used when its answer carries no
 * `coolDownTime`: an older CSP, or one with no resend left, which a click then reports.
 */
const RESEND_COOLDOWN_MS = 60000;

/**
 * The wait before the code can be sent again: the CSP's `coolDownTime`, or the default when
 * it gave none.
 *
 * @param {number|null} [waitMs] - the CSP's wait in milliseconds, if any.
 * @returns {number} milliseconds to wait; 0 means now.
 */
export const resendWaitMs = (waitMs) => (typeof waitMs === "number"
  ? waitMs
  : RESEND_COOLDOWN_MS);
