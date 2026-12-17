/**
 * Waits as the voter reads them, from the `wait` strings of the voting page's i18n.
 */

// Largest unit first: a wait reads in hours from one hour up, in minutes from one minute up.
const UNITS = [["hours", 3600], ["minutes", 60], ["seconds", 1]];

/**
 * A wait in words, rounded up to its largest unit: "2 minutes", "1 hour".
 *
 * @param {Object} i18n - the loaded translations, with `wait.{hours,minutes,seconds}.{one,other}`.
 * @param {number} ms - the wait in milliseconds.
 * @returns {string} the wait.
 */
export const waitText = (i18n, ms) => {
  const seconds = Math.max(1, Math.ceil(ms / 1000));
  const [unit, size] = UNITS.find(([, unitSeconds]) => seconds >= unitSeconds);
  const count = Math.ceil(seconds / size);
  const forms = ((i18n && i18n.wait) || {})[unit] || {};
  const form = count === 1
    ? forms.one
    : forms.other;

  return String(form || "").replace("%{count}", String(count));
};

/**
 * An error's interpolation values, plus `wait` when it carries a `waitMs`.
 *
 * @param {Object} i18n - the loaded translations.
 * @param {Object} [details] - the error's details.
 * @returns {Object} the values to interpolate.
 */
export const withWait = (i18n, details = {}) => (typeof details.waitMs === "number"
  ? { ...details, wait: waitText(i18n, details.waitMs) }
  : details);
