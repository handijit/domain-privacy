import { addDays, addMonths, addYears } from "@handijitcom/date";

import type { RetentionPeriod, RetentionUnit } from "../types/model";

// Retention periods run over calendar days; a day past the end of the month it lands in is that
// month's last day (31 January + 1 month = 28 February), as `@handijitcom/date` counts.

const move = (date: string, count: number, unit: RetentionUnit): string =>
  unit === "day"
    ? addDays(date, count)
    : unit === "month"
      ? addMonths(date, count)
      : addYears(date, count);

const yearOf = (date: string): number => Number(date.slice(0, 4));

const firstOfYear = (year: number): string =>
  `${String(year).padStart(4, "0")}-01-01`;

/**
 * The first day a record may be destroyed: `anchor` plus the period, counted from the anchor's
 * own day or, with `countFrom: "year_end"`, from the 1 January after it (a 2020 invoice kept
 * five years from the year's end is free on 2026-01-01).
 */
const retentionEnd = (
  anchor: string,
  { period, unit, countFrom = "anchor" }: RetentionPeriod
): string =>
  move(
    countFrom === "year_end" ? firstOfYear(yearOf(anchor) + 1) : anchor,
    period,
    unit
  );

/**
 * The last anchor day whose period has ended by `today`: exactly the days for which
 * `retentionEnd(day, rule) <= today`, so a query can compare the column itself.
 */
const retentionCutoff = (
  today: string,
  { period, unit, countFrom = "anchor" }: RetentionPeriod
): string => {
  let cutoff = move(today, -period, unit);
  // From the last day of a month the way back stops at the same day of a longer month, though
  // every later day of it lands on today too.
  while (unit !== "day" && move(addDays(cutoff, 1), period, unit) <= today)
    cutoff = addDays(cutoff, 1);
  return countFrom === "year_end"
    ? addDays(firstOfYear(yearOf(cutoff)), -1)
    : cutoff;
};

/** A calendar day as a Turkish sentence writes it: `2026-12-22` is `22.12.2026`. */
const dayInWords = (date: string): string =>
  date.split("-").reverse().join(".");

export { dayInWords, retentionCutoff, retentionEnd };
