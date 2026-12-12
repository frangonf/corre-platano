import { formatDecimal, formattingLocale } from "@/lib/locale";
import { m } from "@/paraglide/messages.js";

export function sportName(sport: string): string {
  switch (sport) {
    case "running":
      return m.common_sport_running();
    case "walking":
      return m.common_sport_walking();
    case "cycling":
      return m.common_sport_cycling();
    case "other":
      return m.common_sport_other();
    default:
      return sport || m.common_activity();
  }
}

export function formatSport(sport: string): string {
  const name = sportName(sport);
  return name.charAt(0).toLocaleUpperCase(formattingLocale()) + name.slice(1);
}

export function metricUnit(unit: string | null | undefined): string {
  switch (unit) {
    case "m/beat":
      return m.common_unit_metres_beat();
    case "beats/km":
      return m.common_unit_beats_km();
    case "AU":
      return m.common_unit_arbitrary();
    case "steps/min":
      return m.common_unit_steps_min();
    case "strides/min":
      return m.activities_unit_strides_per_min();
    case "cm":
      return m.chart_unit_cm();
    case "bpm":
      return m.chart_unit_bpm();
    case "m":
      return m.chart_unit_m();
    case "source units":
    case null:
    case undefined:
      return m.chart_unit_source_units();
    default:
      return unit;
  }
}

export function formatDistance(distanceM: number | null | undefined): string {
  return distanceM === undefined ||
    distanceM === null ||
    !Number.isFinite(distanceM)
    ? m.common_distance_unavailable()
    : m.common_distance_km({ value: formatDecimal(distanceM / 1_000, 2) });
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) {
    return m.common_time_unavailable();
  }
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const remaining = rounded % 60;
  return `${minutes}:${remaining.toString().padStart(2, "0")}`;
}
