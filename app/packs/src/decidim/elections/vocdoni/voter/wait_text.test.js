import { waitText, withWait } from "src/decidim/elections/vocdoni/voter/wait_text";

const i18n = {
  wait: {
    hours: { one: "1 hour", other: "%{count} hours" },
    minutes: { one: "1 minute", other: "%{count} minutes" },
    seconds: { one: "1 second", other: "%{count} seconds" }
  }
};

describe("waitText()", () => {
  it.each([
    [1000, "1 second"],
    [24588, "25 seconds"],
    [60000, "1 minute"],
    [125000, "3 minutes"],
    [3600000, "1 hour"],
    [80040000, "23 hours"]
  ])("reads %i ms as %s", (ms, text) => {
    expect(waitText(i18n, ms)).toBe(text);
  });
});

describe("withWait()", () => {
  it("adds the wait in words only when the details carry one", () => {
    expect(withWait(i18n, { waitMs: 60000 })).toEqual({ waitMs: 60000, wait: "1 minute" });
    expect(withWait(i18n, { max: 2 })).toEqual({ max: 2 });
    expect(withWait(i18n)).toEqual({});
  });
});
