import type { SelectHTMLAttributes } from "react";
import { m } from "@/paraglide/messages.js";

export function SessionEffort({
  label = m.activities_rpe_label(),
  ...props
}: SelectHTMLAttributes<HTMLSelectElement> & { label?: string }) {
  return (
    <label className="my-3 flex flex-wrap items-center justify-between gap-2 text-sm font-medium">
      {label}
      <select
        name="rpe"
        className="min-h-11 rounded-xl border border-white/15 bg-stone-950 px-3"
        {...props}
      >
        <option value="">{m.activities_rpe_not_recorded()}</option>
        {Array.from({ length: 11 }, (_, value) => (
          <option key={value} value={value}>
            {value}
          </option>
        ))}
      </select>
    </label>
  );
}

export function reportedEffort(data: FormData) {
  const value = data.get("rpe");
  return value == null || value === "" ? {} : { sessionRpe: Number(value) };
}
