/**
 * dates.ts
 *
 * Calendar dates ("YYYY-MM-DD") for form defaults, in the person's own time
 * zone. `new Date().toISOString().slice(0, 10)` is the UTC date: for an
 * agency in New York that's already tomorrow every evening from 7pm (8pm in
 * summer), so a new invoice was dated tomorrow and due a day late.
 *
 * @module apps/binx-web/src/lib/dates.ts
 */

const pad = (value: number) => String(value).padStart(2, "0");

/** The local calendar date of `date` (default: now), as "YYYY-MM-DD". */
export function localIsoDate(date: Date = new Date()): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** `iso` ("YYYY-MM-DD") plus `days` calendar days. Pure date math: no time zone can shift it. */
export function addDaysIso(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  return date.toISOString().slice(0, 10);
}

/** "YYYY-MM-DD" as a short local date, e.g. "Jan 15, 2027". */
export function formatIsoDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}
