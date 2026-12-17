import { interpolate, setDisabled, setText, toggle } from "src/decidim/elections/vocdoni/voter/dom";
import { waitText } from "src/decidim/elections/vocdoni/voter/wait_text";

/**
 * The "send my code again" cooldown.
 *
 * Three things have to say the same thing at every instant, or the screen lies
 * to the voter at the most anxious moment of the flow:
 *
 *   the button   genuinely `disabled` — and therefore `aria-disabled` too,
 *                because {@link setDisabled} sets both — while the wait runs.
 *                It *looks* unavailable, so it has to *be* unavailable: a
 *                greyed-out control that still works teaches the voter that
 *                greyed-out means nothing, and lets a code be requested as fast
 *                as the button can be clicked.
 *   the line     "You can ask for it again in N seconds", counted down once a
 *                second — and removed entirely when the wait is over, rather
 *                than replaced by a second sentence about a button that is now
 *                simply available.
 *   the moment   the wait ends is announced, once, in the live region. That is
 *                what replaces the click-refusal this used to rely on: a
 *                disabled button leaves the tab order, so nobody is left
 *                clicking at a control that answers nothing — but nobody is
 *                watching a silent countdown either.
 *
 * Keeping all three in one place is the point: they drifted apart when the
 * countdown and the click handler each owned half of the state.
 */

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

/**
 * Wires a cooldown to a button and the line that describes it.
 *
 * @param {Object} options - dependencies.
 * @param {Element} options.button - the resend button.
 * @param {Element} options.hint - the countdown line beside it.
 * @param {Object} options.i18n - the loaded translations.
 * @param {Object} options.ui - the voting page's shared surfaces, for `announce`.
 * @returns {Object} `{ start, release, lock, locked }`.
 */
export const createResendCooldown = ({ button, hint, i18n, ui }) => {
  let timer = null;
  let until = 0;

  /**
   * Locks or unlocks the button, for real: `disabled` as well as
   * `aria-disabled`, so the DOM agrees with what the styling is saying.
   *
   * @param {boolean} isLocked - true while the button must not act.
   * @returns {void} nothing.
   */
  const setLocked = (isLocked) => setDisabled(button, isLocked);

  const stop = () => {
    if (timer) {
      window.clearInterval(timer);
      timer = null;
    }

    until = 0;
  };

  // How many whole seconds are left; 0 once the wait is over.
  const remainingSeconds = () => Math.max(0, Math.ceil((until - Date.now()) / 1000));

  const showCountdown = (seconds) => {
    setLocked(true);
    setText(hint, interpolate(i18n.otp.resend_wait, { wait: waitText(i18n, seconds * 1000) }));
    toggle(hint, true);
  };

  /**
   * Frees the button and takes the countdown line away with it.
   *
   * @returns {void} nothing.
   */
  const release = () => {
    stop();
    setLocked(false);
    setText(hint, "");
    toggle(hint, false);
  };

  // Not a live region: announcing every second would talk over the rest of the
  // step. Only the moment the wait ends is announced.
  const tick = () => {
    const remaining = remainingSeconds();

    if (remaining > 0) {
      showCountdown(remaining);

      return;
    }

    release();
    ui.announce(i18n.otp.resend_ready);
  };

  /**
   * Starts a wait. Called after every code the CSP sends, including the one
   * `authStep0` sends on the way into the step, so the button cannot be hammered
   * from the moment the screen appears.
   *
   * @param {number|null} [ms] - the CSP's wait (see {@link resendWaitMs}); 0 frees the button now.
   * @returns {void} nothing.
   */
  const start = (ms) => {
    const wait = resendWaitMs(ms);

    stop();

    if (wait <= 0) {
      release();

      return;
    }

    until = Date.now() + wait;
    showCountdown(Math.ceil(wait / 1000));
    timer = window.setInterval(tick, 1000);
  };

  /**
   * Whether the wait is still running.
   *
   * The button is genuinely `disabled` while it is, so no click from the page
   * can get past it; this is the belt to that pair of braces, for anything that
   * reaches the handler another way.
   *
   * @returns {boolean} true while a code must not be asked for.
   */
  const locked = () => remainingSeconds() > 0;

  /**
   * Locks the button with no countdown, e.g. while a request is in flight; a running wait
   * stops, so a late tick cannot free the button. `lock(false)` only unlocks it.
   *
   * @param {boolean} isLocked - true while the button must not act.
   * @returns {void} nothing.
   */
  const lock = (isLocked) => {
    if (isLocked) {
      stop();
    }

    setLocked(isLocked);
  };

  return { start, release, lock, locked };
};

export default createResendCooldown;
