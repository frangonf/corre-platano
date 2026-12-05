export function formatSport(sport: string): string {
  return sport.length === 0
    ? "Activity"
    : `${sport.charAt(0).toUpperCase()}${sport.slice(1)}`;
}

export function formatDistance(distanceM: number | null | undefined): string {
  return distanceM === undefined ||
    distanceM === null ||
    !Number.isFinite(distanceM)
    ? "Distance unavailable"
    : `${(distanceM / 1_000).toFixed(2)} km`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds === undefined || seconds === null || !Number.isFinite(seconds)) {
    return "Time unavailable";
  }
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  const remaining = rounded % 60;
  return `${minutes}:${remaining.toString().padStart(2, "0")}`;
}
