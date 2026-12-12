import { getLocale } from "@/paraglide/runtime.js";

// English uses the app's established day–month–year convention.
export function formattingLocale(): string {
  const locale = getLocale();
  return locale === "en" ? "en-GB" : locale;
}

export function formatDecimal(
  value: number,
  digits: number,
  signed = false,
): string {
  return value.toLocaleString(formattingLocale(), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    useGrouping: false,
    signDisplay: signed ? "always" : "auto",
  });
}
