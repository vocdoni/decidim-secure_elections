/* global jest */
/* eslint-disable camelcase -- mirrors the Rails i18n keys */
import { runOtp } from "src/decidim/elections/vocdoni/voter/booth_otp";
import { ErrorCode, VoteError } from "src/decidim/elections/vocdoni/voter/errors";

const panelMarkup = `
  <section data-panel>
    <form data-vocdoni-otp-form>
      <input data-vocdoni-otp-code>
      <p data-vocdoni-otp-feedback></p>
      <button type="button" data-vocdoni-otp-resend>resend</button>
    </form>
  </section>`;

const ctxFor = () => {
  document.body.innerHTML = panelMarkup;

  return {
    config: {
      i18n: {
        otp: {
          required: "Code required",
          resend: "Resend",
          resend_wait: "Wait %{wait}",
          resent: "Sent",
          restart: "Start again",
          restart_needed: "Start again first",
          restart_wait: "Start again in %{wait}"
        },
        status: { authenticating: "Auth…", sending_code: "Sending…" },
        errors: {
          unknown: "Unknown error",
          otp_locked: "Locked",
          otp_resend_limit: "Still works",
          auth_cooldown: "Cooldown %{wait}",
          auth_rate_limited: "Rate limited %{wait}"
        },
        wait: {
          hours: { one: "1 h", other: "%{count} h" },
          minutes: { one: "1 min", other: "%{count} min" },
          seconds: { one: "1 s", other: "%{count} s" }
        }
      }
    },
    showPanel: () => document.querySelector("[data-panel]"),
    progress: jest.fn()
  };
};

// Lets a click's chain of awaits run to the end.
const settle = async () => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const resendButton = () => document.querySelector("[data-vocdoni-otp-resend]");

const submit = (code) => {
  document.querySelector("[data-vocdoni-otp-code]").value = code;
  document.querySelector("[data-vocdoni-otp-form]").dispatchEvent(new Event("submit", { cancelable: true }));
};

describe("runOtp()", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  it("resolves once the CSP accepts the code", async () => {
    const flow = { confirmOtp: jest.fn().mockResolvedValue(), resendOtp: jest.fn() };

    const done = runOtp(ctxFor(), flow);
    submit("123456");
    await done;

    expect(flow.confirmOtp).toHaveBeenCalledWith("123456");
  });

  it("drops its listeners once done, so a later sign-in confirms each code once", async () => {
    const ctx = ctxFor();
    const first = { confirmOtp: jest.fn().mockResolvedValue(), resendOtp: jest.fn() };
    const second = { confirmOtp: jest.fn().mockResolvedValue(), resendOtp: jest.fn() };

    const firstRun = runOtp(ctx, first);
    submit("111111");
    await firstRun;

    const secondRun = runOtp(ctx, second);
    submit("222222");
    await secondRun;

    expect(first.confirmOtp).toHaveBeenCalledTimes(1);
    expect(second.confirmOtp).toHaveBeenCalledTimes(1);
    expect(second.confirmOtp).toHaveBeenCalledWith("222222");
  });

  it("asks for a code before calling the CSP", () => {
    jest.useFakeTimers();
    const flow = { confirmOtp: jest.fn(), resendOtp: jest.fn() };

    runOtp(ctxFor(), flow);
    submit("  ");

    expect(flow.confirmOtp).not.toHaveBeenCalled();
    const feedback = document.querySelector("[data-vocdoni-otp-feedback]");
    expect(feedback.textContent).toBe("Code required");
    expect(feedback.classList.contains("is-visible")).toBe(true);
    expect(document.querySelector("[data-vocdoni-otp-code]").classList.contains("is-invalid-input")).toBe(true);
  });

  it("counts down the CSP's own wait before the code can be sent again", () => {
    jest.useFakeTimers();
    const flow = { confirmOtp: jest.fn(), resendOtp: jest.fn() };

    runOtp(ctxFor(), flow, { waitMs: 120000 });

    const resend = document.querySelector("[data-vocdoni-otp-resend]");
    expect(resend.disabled).toBe(true);
    expect(resend.textContent).toBe("Wait 2 min");
    jest.advanceTimersByTime(120000);
    expect(resend.disabled).toBe(false);
    expect(resend.textContent).toBe("Resend");
  });

  it("starts again with a new step 0 once the code is locked", async () => {
    jest.useFakeTimers();
    const flow = { confirmOtp: jest.fn().mockRejectedValue(new VoteError(ErrorCode.OTP_LOCKED)), resendOtp: jest.fn() };
    const restart = jest.fn().mockResolvedValue({ needsOtp: true, waitMs: 60000 });

    runOtp(ctxFor(), flow, { waitMs: 60000, restart });
    submit("000000");
    await Promise.resolve();
    await Promise.resolve();

    const resend = document.querySelector("[data-vocdoni-otp-resend]");
    expect(document.querySelector("[data-vocdoni-otp-feedback]").textContent).toBe("Locked");
    expect(resend.disabled).toBe(false);
    expect(resend.textContent).toBe("Start again");

    resend.click();
    await Promise.resolve();
    await Promise.resolve();

    expect(restart).toHaveBeenCalledTimes(1);
    expect(flow.resendOtp).not.toHaveBeenCalled();
    expect(resend.disabled).toBe(true);
    expect(resend.textContent).toBe("Wait 1 min");
  });

  it("starts again once however fast the button is clicked", async () => {
    jest.useFakeTimers();
    const flow = { confirmOtp: jest.fn().mockRejectedValue(new VoteError(ErrorCode.OTP_LOCKED)), resendOtp: jest.fn() };
    let finish = null;
    const restart = jest.fn(() => new Promise((done) => {
      finish = done;
    }));

    runOtp(ctxFor(), flow, { waitMs: 0, restart });
    submit("000000");
    await settle();

    resendButton().click();
    resendButton().click();
    resendButton().dispatchEvent(new Event("click"));

    expect(restart).toHaveBeenCalledTimes(1);
    expect(resendButton().disabled).toBe(true);

    finish({ needsOtp: true, waitMs: 60000 });
    await settle();
    expect(restart).toHaveBeenCalledTimes(1);
    expect(resendButton().textContent).toBe("Wait 1 min");
  });

  it("holds a failed restart for the CSP's wait, then leads back to it, not to the dead token", async () => {
    jest.useFakeTimers();
    const flow = { confirmOtp: jest.fn().mockRejectedValue(new VoteError(ErrorCode.OTP_LOCKED)), resendOtp: jest.fn() };
    const restart = jest.fn().mockRejectedValue(new VoteError(ErrorCode.AUTH_COOLDOWN, { details: { waitMs: 30000 } }));

    runOtp(ctxFor(), flow, { waitMs: 0, restart });
    submit("000000");
    await settle();
    resendButton().click();
    await settle();

    expect(document.querySelector("[data-vocdoni-otp-feedback]").textContent).toBe("Cooldown 30 s");
    expect(resendButton().disabled).toBe(true);
    expect(resendButton().textContent).toBe("Start again in 30 s");

    flow.confirmOtp.mockClear();
    submit("123456");
    expect(flow.confirmOtp).not.toHaveBeenCalled();
    expect(document.querySelector("[data-vocdoni-otp-feedback]").textContent).toBe("Start again first");

    jest.advanceTimersByTime(30000);
    expect(resendButton().disabled).toBe(false);
    expect(resendButton().textContent).toBe("Start again");
  });

  it("keeps the working code when resends are spent and offers a restart only after the last wait", async () => {
    jest.useFakeTimers();
    const flow = {
      confirmOtp: jest.fn().mockResolvedValue(),
      resendOtp: jest.fn().mockRejectedValue(new VoteError(ErrorCode.OTP_RESEND_LIMIT))
    };
    const restart = jest.fn();

    const done = runOtp(ctxFor(), flow, { waitMs: 0, restart });
    resendButton().click();
    await settle();

    expect(document.querySelector("[data-vocdoni-otp-feedback]").textContent).toBe("Still works");
    expect(restart).not.toHaveBeenCalled();
    expect(resendButton().disabled).toBe(true);
    expect(resendButton().textContent).toBe("Start again in 1 min");

    jest.advanceTimersByTime(60000);
    expect(resendButton().disabled).toBe(false);
    expect(resendButton().textContent).toBe("Start again");

    submit("123456");
    await done;
    expect(flow.confirmOtp).toHaveBeenCalledWith("123456");
  });

  it("counts the rolling send cap down instead of calling it spent resends", async () => {
    jest.useFakeTimers();
    const flow = {
      confirmOtp: jest.fn(),
      resendOtp: jest.fn().mockRejectedValue(new VoteError(ErrorCode.AUTH_RATE_LIMITED, { details: { waitMs: 80040000 } }))
    };

    runOtp(ctxFor(), flow, { waitMs: 0, restart: jest.fn() });
    resendButton().click();
    await settle();

    expect(document.querySelector("[data-vocdoni-otp-feedback]").textContent).toBe("Rate limited 23 h");
    expect(resendButton().disabled).toBe(true);
    expect(resendButton().textContent).toBe("Wait 23 h");
  });

  it("offers no resend countdown when the CSP has no resend left", () => {
    jest.useFakeTimers();
    const flow = { confirmOtp: jest.fn(), resendOtp: jest.fn() };

    runOtp(ctxFor(), flow, { waitMs: null, noResend: true, restart: jest.fn() });

    expect(resendButton().disabled).toBe(true);
    expect(resendButton().textContent).toBe("Start again in 1 min");
    jest.advanceTimersByTime(60000);
    expect(resendButton().textContent).toBe("Start again");
  });
});
