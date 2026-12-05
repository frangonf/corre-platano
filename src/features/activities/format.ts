import { m } from "@/paraglide/messages.js";

export function formatSport(sport: string): string {
  return sport.length === 0
    ? m.common_activity()
    : `${sport.charAt(0).toUpperCase()}${sport.slice(1)}`;
}

export function formatDistance(distanceM: number | null | undefined): string {
  return distanceM === undefined ||
    distanceM === null ||
    !Number.isFinite(distanceM)
    ? m.common_distance_unavailable()
    : m.common_distance_km({ value: (distanceM / 1_000).toFixed(2) });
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
