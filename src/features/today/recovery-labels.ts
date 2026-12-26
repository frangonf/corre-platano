import { m } from "@/paraglide/messages.js";

export const fieldStyle =
  "mt-1 block min-h-11 w-full min-w-0 rounded-xl border border-white/15 bg-stone-950 px-2 text-base text-stone-100";

export const metricLabels = {
  fatigue: m.checkin_fatigue,
  stress: m.checkin_stress,
  soreness: m.checkin_soreness,
  sleepQuality: m.checkin_sleep_quality,
  sleepMinutes: m.checkin_sleep_minutes,
  restingHrBpm: m.checkin_rest_hr,
  rmssdMs: m.checkin_rmssd,
};

export const windowLabels = {
  morningLying: m.checkin_lying,
  morningSeated: m.checkin_seated,
  morningStanding: m.checkin_standing,
  overnight: m.checkin_overnight,
};
