const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

/** Compact age for lists: "now", "5m", "3h", "2d", "3w", "Mar 4", "Mar 4, 2024". */
export function shortAge(seconds: number, now = Date.now() / 1000): string {
  const diff = Math.max(0, now - seconds);
  if (diff < MINUTE) return "now";
  if (diff < HOUR) return `${Math.floor(diff / MINUTE)}m`;
  if (diff < DAY) return `${Math.floor(diff / HOUR)}h`;
  if (diff < WEEK) return `${Math.floor(diff / DAY)}d`;
  if (diff < 5 * WEEK) return `${Math.floor(diff / WEEK)}w`;
  const date = new Date(seconds * 1000);
  const sameYear = date.getFullYear() === new Date(now * 1000).getFullYear();
  return date.toLocaleDateString(undefined, sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
}

/** "5 minutes ago", "3 days ago"... */
export function longAge(seconds: number, now = Date.now() / 1000): string {
  const diff = Math.max(0, now - seconds);
  const fmt = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  if (diff < MINUTE) return fmt.format(0, "second");
  if (diff < HOUR) return fmt.format(-Math.floor(diff / MINUTE), "minute");
  if (diff < DAY) return fmt.format(-Math.floor(diff / HOUR), "hour");
  if (diff < 30 * DAY) return fmt.format(-Math.floor(diff / DAY), "day");
  if (diff < 365 * DAY) return fmt.format(-Math.floor(diff / (30 * DAY)), "month");
  return fmt.format(-Math.floor(diff / (365 * DAY)), "year");
}

/** Full local date and time. */
export function fullDate(seconds: number): string {
  return new Date(seconds * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
