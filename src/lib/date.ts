import { formattingLocale } from "@/lib/locale";
import { Temporal } from "temporal-polyfill";

export function localDateOffset(days: number): string {
  const date = new Date();
  date.setHours(12, 0, 0, 0);
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/** Formats an ISO calendar date such as 2026-01-05 as "5 Jan". */
export function formatLocalDate(isoDate: string): string {
  return formatPlainDate(isoDate, { day: "numeric", month: "short" });
}

/** Formats an ISO calendar date such as 2026-01-05 as "5 Jan 2026". */
export function formatLocalDateWithYear(isoDate: string): string {
  return formatPlainDate(isoDate, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

function formatPlainDate(
  isoDate: string,
  options: Intl.DateTimeFormatOptions,
): string {
  try {
    return Temporal.PlainDate.from(isoDate).toLocaleString(
      formattingLocale(),
      options,
    );
  } catch {
    return isoDate;
  }
}
