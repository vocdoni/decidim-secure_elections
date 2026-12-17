import { ErrorCode, asksToWait, needsNewCode } from "src/decidim/elections/vocdoni/voter/errors";
import { interpolate, message } from "src/decidim/elections/vocdoni/voter/booth_text";
import { resendWaitMs } from "src/decidim/elections/vocdoni/voter/resend_cooldown";
import { waitText } from "src/decidim/elections/vocdoni/voter/wait_text";

/**
 * Shows the OTP panel (the backend's pre-ballot partial) and resolves once the
 * CSP accepts a code. The panel's listeners are removed on success, so a later
 * sign-in on the same page does not confirm the code twice. Progress goes to
 * the booth's status line; errors go under the field, the way Decidim's form
 * builder shows them.
 *
 * @param {Object} ctx - booth context (config, showPanel, progress).
 * @param {Object} flow - the voter flow (`confirmOtp`, `resendOtp`).
 * @param {Object} [options] - what step 0 left.
 * @param {number|null} [options.waitMs] - the CSP's wait before the code can be sent again.
 * @param {boolean} [options.noResend] - the CSP will not send this code again.
 * @param {Function|null} [options.restart] - a new step 0, for when the code is dead.
 * @returns {Promise<void>} resolves once the code is accepted.
 */
export const runOtp = (ctx, flow, { waitMs = null, noResend = false, restart = null } = {}) => new Promise((resolve) => {
  const { i18n } = ctx.config;
  const panel = ctx.showPanel();
  const form = panel.querySelector("[data-vocdoni-otp-form]");
  const input = panel.querySelector("[data-vocdoni-otp-code]");
  const feedback = panel.querySelector("[data-vocdoni-otp-feedback]");
  const resend = panel.querySelector("[data-vocdoni-otp-resend]");
  const label = input.closest("label");
  const listeners = new AbortController();
  let timer = null;
  // When the running wait ends, as a `Date.now()` timestamp.
  let until = 0;
  // What the button does: "resend", "restart" (a new step 0) or "none".
  let mode = "resend";
  // True while a click is being handled, so a second one cannot send twice.
  let busy = false;
  // True after a failed restart: step 0 drops the token first, so no code can be confirmed.
  let tokenLost = false;
  // The CSP's last wait between sends, for how long to hold "Start again" while the code works.
  let lastWaitMs = resendWaitMs(null);

  const showError = (text) => {
    feedback.textContent = text || "";
    feedback.classList.toggle("is-visible", Boolean(text));
    input.classList.toggle("is-invalid-input", Boolean(text));
    if (label) {
      label.classList.toggle("is-invalid-label", Boolean(text));
    }
  };

  const paint = () => {
    const leftMs = Math.max(0, until - Date.now());
    const key = mode === "restart"
      ? "restart"
      : "resend";
    resend.textContent = leftMs > 0
      ? interpolate(i18n.otp[`${key}_wait`], { wait: waitText(i18n, leftMs) })
      : i18n.otp[key];
    resend.disabled = busy || mode === "none" || leftMs > 0;
    if (leftMs <= 0) {
      clearInterval(timer);
    }
  };

  const countdown = (ms) => {
    clearInterval(timer);
    until = Date.now() + ms;
    timer = setInterval(paint, 1000);
    paint();
  };

  // The code still works but cannot be sent again: offer a new step 0 once the CSP would send one.
  const outOfResends = () => {
    mode = restart
      ? "restart"
      : "none";
    countdown(lastWaitMs);
  };

  const afterSend = (sent) => {
    const wait = sent && sent.waitMs;
    if (typeof wait === "number" && wait > 0) {
      lastWaitMs = wait;
    }
    if (sent && sent.noResend) {
      outOfResends();
    } else {
      mode = "resend";
      countdown(resendWaitMs(wait));
    }
  };

  const deadCode = () => {
    mode = restart
      ? "restart"
      : "none";
    countdown(0);
  };

  const startAgain = async () => {
    try {
      const result = await restart();
      tokenLost = false;
      input.value = "";
      ctx.progress("");
      busy = false;
      afterSend(result);
      input.focus();
    } catch (error) {
      tokenLost = true;
      ctx.progress("");
      showError(message(i18n, error));
      busy = false;
      countdown(asksToWait(error.code)
        ? error.details.waitMs
        : 0);
    }
  };

  const resendCode = async () => {
    try {
      const sent = await flow.resendOtp();
      ctx.progress(i18n.otp.resent);
      busy = false;
      afterSend(sent);
    } catch (error) {
      ctx.progress("");
      showError(message(i18n, error));
      busy = false;
      if (asksToWait(error.code)) {
        countdown(error.details.waitMs);
      } else if (error.code === ErrorCode.OTP_RESEND_LIMIT) {
        // Unlike the voting page, the booth has no other way to a new code.
        outOfResends();
      } else if (needsNewCode(error.code)) {
        deadCode();
      } else {
        paint();
      }
    }
  };

  afterSend({ waitMs, noResend });
  input.value = "";
  input.focus();

  resend.addEventListener("click", async () => {
    if (busy) {
      return;
    }
    busy = true;
    paint();
    showError("");
    if (mode === "restart") {
      ctx.progress(i18n.status.authenticating);
      await startAgain();
    } else {
      ctx.progress(i18n.status.sending_code);
      await resendCode();
    }
  }, { signal: listeners.signal });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const code = input.value.trim();
    if (tokenLost) {
      showError(i18n.otp.restart_needed);
      return;
    }
    if (!code) {
      showError(i18n.otp.required);
      return;
    }
    showError("");
    ctx.progress(i18n.status.authenticating);
    try {
      await flow.confirmOtp(code);
      clearInterval(timer);
      listeners.abort();
      ctx.progress("");
      resolve();
    } catch (error) {
      ctx.progress("");
      showError(message(i18n, error));
      if (needsNewCode(error.code)) {
        deadCode();
      }
    }
  }, { signal: listeners.signal });
});
