import { m } from "@/paraglide/messages.js";
import { Temporal } from "temporal-polyfill";

export function localDateOffset(days: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

// Some Chromium builds omit Galician ICU data and silently substitute English.
// Keep the same names in visible labels, date headings and accessible names.
export function calendarMonth(month: number) {
  return m.date_month_long({ index: "n" + month });
}

export function weekday(
  date: Temporal.PlainDate,
  width: "short" | "long" = "short",
) {
  const index = "n" + date.dayOfWeek;
  return width === "short"
    ? m.date_weekday_short({ index })
    : m.date_weekday_long({ index });
}

export function fullCalendarDate(date: Temporal.PlainDate) {
  return m.date_full({
    weekday: weekday(date, "long"),
    day: date.day,
    month: calendarMonth(date.month),
    year: String(date.year),
  });
}

export function formatLocalDate(isoDate: string): string {
  return formatPlainDate(isoDate, false);
}

export function formatLocalDateWithYear(isoDate: string): string {
  return formatPlainDate(isoDate, true);
}

function formatPlainDate(isoDate: string, withYear: boolean): string {
  let date: Temporal.PlainDate;
  try {
    date = Temporal.PlainDate.from(isoDate);
  } catch {
    return isoDate;
  }
  const month = m.date_month_short({ index: "n" + date.month });
  return withYear
    ? m.date_short_year({ day: date.day, month, year: String(date.year) })
    : m.date_day_month({ day: date.day, month });
}
