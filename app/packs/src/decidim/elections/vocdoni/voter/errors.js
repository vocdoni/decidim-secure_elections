/**
 * Error vocabulary for the voting page.
 *
 * The voting page never shows a raw API error to the voter: an error is classified
 * into one of a handful of *states*, each of which has an honest, actionable
 * message. In particular `RELAY_UNCONFIRMED` exists because a vote that fails
 * mid-relay may still have landed on chain — telling the voter it failed would
 * be a lie, and would push them into casting a second (rejected) ballot.
 *
 * NETWORK            the browser could not reach the API (offline, DNS, CORS)
 * AUTH_REJECTED      the census rejected the supplied credentials
 * AUTH_COOLDOWN      too many code requests too fast; the CSP says to wait
 * AUTH_RATE_LIMITED  too many sign-in attempts; the CSP says when to retry
 * OTP_REJECTED       the 2FA code did not match — retryable, the token survives
 * OTP_SUPERSEDED     the code is from an earlier, expired message — retryable
 * OTP_LOCKED         too many wrong codes; the voter must identify again
 * OTP_EXPIRED        the 2FA session is over; the voter must identify again
 * OTP_RESEND_LIMIT   the code cannot be sent again; it still works
 * OTP_RESEND_FAILED  the CSP would not send another code
 * SIGN_REJECTED      the CSP refused to sign, usually a consumed slot
 * KEYS_UNAVAILABLE   secret-until-the-end keys were never published
 * RELAY_UNCONFIRMED  we lost track of a relay: the vote MAY have landed
 * RELAY_REJECTED     the chain rejected the vote
 * BALLOT_UNSUPPORTED the ballot could not be encoded for this protocol
 * PROCESS_UNAVAILABLE the process could not be read
 * UNKNOWN            anything we did not anticipate
 */

export const ErrorCode = {
  NETWORK: "network",
  AUTH_REJECTED: "auth_rejected",
  AUTH_COOLDOWN: "auth_cooldown",
  AUTH_RATE_LIMITED: "auth_rate_limited",
  OTP_REJECTED: "otp_rejected",
  OTP_SUPERSEDED: "otp_superseded",
  OTP_LOCKED: "otp_locked",
  OTP_EXPIRED: "otp_expired",
  OTP_RESEND_LIMIT: "otp_resend_limit",
  OTP_RESEND_FAILED: "otp_resend_failed",
  SIGN_REJECTED: "sign_rejected",
  KEYS_UNAVAILABLE: "keys_unavailable",
  RELAY_UNCONFIRMED: "relay_unconfirmed",
  RELAY_REJECTED: "relay_rejected",
  BALLOT_UNSUPPORTED: "ballot_unsupported",
  PROCESS_UNAVAILABLE: "process_unavailable",
  UNKNOWN: "unknown"
};

/** An error the voting page knows how to present to a voter. */
export class VoteError extends Error {

  /**
   * Builds a classified voting page error.
   *
   * @param {string} code - one of {@link ErrorCode}.
   * @param {Object} [options] - extra context.
   * @param {Error} [options.cause] - the underlying error. It is kept for
   *   callers to inspect, and is never rendered or logged.
   * @param {Object} [options.details] - values the message interpolates, e.g.
   *   `{ waitMs }` for a wait. Never anything secret.
   */
  constructor(code, options = {}) {
    super(code);
    this.name = "VoteError";
    this.code = code;
    this.cause = options.cause;
    this.details = options.details || {};
  }
}

/**
 * Backend error codes the voting page has to tell apart. They are the `code` field of
 * the API's error body, not the HTTP status: the CSP answers 401 for a wrong
 * one-time code, for a cooldown and for an unverified token alike, so the HTTP
 * status on its own cannot drive an honest message.
 *
 * Observed against the live API.
 */
const ApiErrorCode = {
  // 401 - a wrong or spent code on backends without the codes below; also "the token is not verified".
  AUTH_REQUIRED: 40001,

  // 400 - "no contact information provided (email or phone)".
  MISSING_CONTACT: 40005,

  // 404 - "census participant not found"; also raised for a wrong contact.
  PARTICIPANT_NOT_FOUND: 40029,

  // 400 - too many attempts: with `data.retryAfter` (seconds), a rate limit; on a resend
  // without it, the code's resends are spent.
  RATE_LIMITED: 40017,

  // 401 - "attempt cooldown time not reached", with `data.coolDownTime`.
  COOLDOWN: 40103,

  // 401 - the code step's own refusals: a wrong code and an earlier, expired one may be retried
  // with the same token; a locked or expired code needs a new one, which only step 0 gives.
  CODE_MISMATCH: 40104,
  CODE_LOCKED: 40105,
  CODE_EXPIRED: 40106,
  CODE_SUPERSEDED: 40107
};

/**
 * The backend's own error code, when the throwable is an API error.
 *
 * @param {*} error - any throwable.
 * @returns {number|null} the numeric code, or null.
 */
const apiErrorCode = (error) => {
  if (!error) {
    return null;
  }

  const code = typeof error.code === "number"
    ? error.code
    : error.body && error.body.code;

  return typeof code === "number"
    ? code
    : null;
};

/** The CSP's longest backoff; a bogus value must not lock the UI for longer. */
const MAX_COOLDOWN_MS = 60 * 60 * 1000;

/** The CSP's longest rate-limit window: its rolling 24 h cap on codes sent. */
const MAX_RATE_LIMIT_MS = 24 * 60 * 60 * 1000;

// A CSP wait in milliseconds, rounded and capped, or null when it is not a usable number.
const boundedMs = (raw) => (typeof raw === "number" && Number.isFinite(raw) && raw >= 0
  ? Math.min(Math.round(raw), MAX_COOLDOWN_MS)
  : null);

/**
 * How long the CSP wants us to wait, from a cooldown error.
 *
 * `data.coolDownTime` is in **milliseconds**: staging answered 24588 and the
 * very next attempt, 28 seconds later, was accepted.
 *
 * @param {*} error - the throwable from an auth call.
 * @returns {number|null} milliseconds to wait, or null when unknown.
 */
const cooldownMsFrom = (error) => boundedMs(error && error.body && error.body.data &&
  error.body.data.coolDownTime) || null;

/**
 * The wait before the code can be sent again, from a successful step 0 or resend
 * (`coolDownTime`, milliseconds; 0 means now).
 *
 * @param {Object} response - the CSP's answer.
 * @returns {number|null} milliseconds to wait, or null when the answer has none.
 */
export const resendWaitMsFrom = (response) => boundedMs(response && response.coolDownTime);

/**
 * True when the failure is "we could not talk to the server", as opposed to
 * "the server said no". `fetch` rejects with a TypeError for every transport
 * level failure; `AbortError` covers timeouts and page unloads.
 *
 * @param {*} error - any throwable.
 * @returns {boolean} true for transport failures.
 */
export const isNetworkError = (error) => {
  if (!error) {
    return false;
  }

  if (error instanceof VoteError) {
    return error.code === ErrorCode.NETWORK;
  }

  // An API error always carries an HTTP status; a transport failure never does.
  if (typeof error.status === "number") {
    return false;
  }

  return error.name === "TypeError" || error.name === "AbortError" || error.name === "TimeoutError";
};

/**
 * Wraps an arbitrary throwable into a {@link VoteError} with a sensible code.
 *
 * @param {*} error - the original throwable.
 * @param {string} fallback - the code to use when nothing more specific applies.
 * @returns {VoteError} the classified error.
 */
export const toVoteError = (error, fallback = ErrorCode.UNKNOWN) => {
  if (error instanceof VoteError) {
    return error;
  }

  return new VoteError(isNetworkError(error)
    ? ErrorCode.NETWORK
    : fallback, { cause: error });
};

/**
 * The cooldown a rate-limited auth call ran into, as a voting page error carrying the
 * wait in `waitMs`.
 *
 * @param {*} error - the throwable from an auth call.
 * @returns {VoteError|null} the classified error, or null when it is not one.
 */
export const toCooldownError = (error) => {
  if (apiErrorCode(error) !== ApiErrorCode.COOLDOWN) {
    return null;
  }

  return new VoteError(ErrorCode.AUTH_COOLDOWN, {
    cause: error,
    details: { waitMs: Math.max(1000, cooldownMsFrom(error) || 0) }
  });
};

/**
 * A rate limit (40017 with `data.retryAfter`, seconds), carrying its wait in `waitMs`.
 *
 * @param {*} error - the throwable from `authStep0` or `resend`.
 * @returns {VoteError|null} the classified error, or null when it is not one.
 */
export const toRateLimitError = (error) => {
  const retryAfter = error && error.body && error.body.data && error.body.data.retryAfter;

  if (apiErrorCode(error) !== ApiErrorCode.RATE_LIMITED || typeof retryAfter !== "number" || retryAfter <= 0) {
    return null;
  }

  return new VoteError(ErrorCode.AUTH_RATE_LIMITED, {
    cause: error,
    details: { waitMs: Math.min(retryAfter * 1000, MAX_RATE_LIMIT_MS) }
  });
};

/** What the code step's refusals mean for the voter. */
const OTP_CODES = {
  [ApiErrorCode.AUTH_REQUIRED]: ErrorCode.OTP_REJECTED,
  [ApiErrorCode.CODE_MISMATCH]: ErrorCode.OTP_REJECTED,
  [ApiErrorCode.CODE_SUPERSEDED]: ErrorCode.OTP_SUPERSEDED,
  [ApiErrorCode.CODE_LOCKED]: ErrorCode.OTP_LOCKED,
  [ApiErrorCode.CODE_EXPIRED]: ErrorCode.OTP_EXPIRED
};

/**
 * Whether only a new code from step 0 can fix the failure: a resend never replaces a dead code.
 *
 * @param {string} code - an {@link ErrorCode}.
 * @returns {boolean} true for a locked or expired code.
 */
export const needsNewCode = (code) => code === ErrorCode.OTP_EXPIRED || code === ErrorCode.OTP_LOCKED;

/**
 * Whether the failure is a wait the CSP timed, with its length in `details.waitMs`.
 *
 * @param {string} code - an {@link ErrorCode}.
 * @returns {boolean} true for a cooldown or a rate limit.
 */
export const asksToWait = (code) => code === ErrorCode.AUTH_COOLDOWN || code === ErrorCode.AUTH_RATE_LIMITED;

/**
 * Classifies an `authStep1` failure. Anything not named above means the session is gone.
 *
 * @param {*} error - the throwable from `authStep1`.
 * @returns {VoteError} the classified error.
 */
export const toOtpError = (error) => toCooldownError(error) ||
  toVoteError(error, OTP_CODES[apiErrorCode(error)] || ErrorCode.OTP_EXPIRED);

/**
 * Classifies a `resend` failure: a resend never issues a new code, so a dead code (40106) sends
 * the voter back to step 0, and the send cap or spent resends (40017) leave the code they have.
 *
 * @param {*} error - the throwable from `resend`.
 * @returns {VoteError} the classified error.
 */
export const toResendError = (error) => {
  const code = apiErrorCode(error);

  if (code === ApiErrorCode.CODE_EXPIRED) {
    return toVoteError(error, ErrorCode.OTP_EXPIRED);
  }

  // With `retryAfter` it is the rolling send cap, a wait; without it, the code's resends are spent.
  if (code === ApiErrorCode.RATE_LIMITED) {
    return toRateLimitError(error) || toVoteError(error, ErrorCode.OTP_RESEND_LIMIT);
  }

  return toCooldownError(error) || toVoteError(error, ErrorCode.OTP_RESEND_FAILED);
};
