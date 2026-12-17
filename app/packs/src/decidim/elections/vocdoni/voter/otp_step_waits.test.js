/* global jest */

import { VoteError, ErrorCode } from "src/decidim/elections/vocdoni/voter/errors";
import { byId, i18n, openOtp } from "src/decidim/elections/vocdoni/voter/voting_page_fixture";
import { interpolate } from "src/decidim/elections/vocdoni/voter/dom";
import { waitText } from "src/decidim/elections/vocdoni/voter/wait_text";

// The countdown copy, from the strings the gem ships.
const waitHint = (seconds) => interpolate(i18n.otp.resend_wait, { wait: waitText(i18n, seconds * 1000) });

afterEach(() => {
  jest.useRealTimers();
  document.body.innerHTML = "";
});

describe("the resend button's long waits", () => {
  it("counts the rolling send cap down in hours", async () => {
    const { flow } = await openOtp({ fakeTimers: true });

    jest.advanceTimersByTime(61000);
    flow.resendOtp.mockRejectedValue(new VoteError(ErrorCode.AUTH_RATE_LIMITED, { details: { waitMs: 80040000 } }));
    byId("js-vocdoni-otp-resend").click();
    await Promise.resolve();
    await Promise.resolve();

    expect(byId("js-vocdoni-otp-resend").getAttribute("aria-disabled")).toBe("true");
    expect(byId("js-vocdoni-otp-resend-hint").textContent).toBe(waitHint(80040));
    expect(waitHint(80040)).toContain("23 hours");
  });

  it("keeps the button locked, with no countdown, when no resend is left", async () => {
    const { ui } = await openOtp({ fakeTimers: true, waitMs: null, noResend: true });

    jest.advanceTimersByTime(61000);

    expect(byId("js-vocdoni-otp-resend").getAttribute("aria-disabled")).toBe("true");
    expect(byId("js-vocdoni-otp-resend-hint").textContent).toBe("");
    expect(ui.announce).not.toHaveBeenCalledWith(i18n.otp.resend_ready);
  });
});
