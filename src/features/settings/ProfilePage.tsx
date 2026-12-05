import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { WorkspaceBackLink } from "@/features/layout/WorkspaceLayout";
import type {
  AthleteProfileEntry,
  LoadSeed,
  MetricsApi,
} from "@/lib/tauri-metrics";

type ProfilePageProps = {
  api: MetricsApi;
};

type ProfileFormState = {
  effectiveDate: string;
  restingHrBpm: string;
  maxHrBpm: string;
  zone1MaxBpm: string;
  zone2MaxBpm: string;
  zone3MaxBpm: string;
  zone4MaxBpm: string;
  cadenceUnit: "strides" | "steps";
};

const EMPTY_FORM: ProfileFormState = {
  effectiveDate: "",
  restingHrBpm: "",
  maxHrBpm: "",
  zone1MaxBpm: "",
  zone2MaxBpm: "",
  zone3MaxBpm: "",
  zone4MaxBpm: "",
  cadenceUnit: "strides",
};

export function ProfilePage({ api }: ProfilePageProps) {
  const queryClient = useQueryClient();
  const history = useQuery({
    queryKey: ["profile-history"],
    queryFn: api.profileHistory,
    networkMode: "always",
  });
  const seed = useQuery({
    queryKey: ["load-seed"],
    queryFn: api.loadSeed,
    networkMode: "always",
  });
  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["profile-history"] }),
      queryClient.invalidateQueries({ queryKey: ["load-seed"] }),
      queryClient.invalidateQueries({ queryKey: ["daily-series"] }),
      queryClient.invalidateQueries({ queryKey: ["activity-metrics"] }),
    ]);
  };
  const upsert = useMutation({
    mutationFn: api.upsertProfileEntry,
    networkMode: "always",
    onSuccess: invalidate,
  });
  const remove = useMutation({
    mutationFn: api.deleteProfileEntry,
    networkMode: "always",
    onSuccess: invalidate,
  });
  const saveSeed = useMutation({
    mutationFn: api.upsertLoadSeed,
    networkMode: "always",
    onSuccess: invalidate,
  });
  const clearSeed = useMutation({
    mutationFn: () => api.clearLoadSeed(),
    networkMode: "always",
    onSuccess: invalidate,
  });

  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <WorkspaceBackLink to="/settings">Back to settings</WorkspaceBackLink>
      <h1 className="mt-6 text-3xl font-black">Athlete profile</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-400">
        Entries are effective-dated: the latest entry on or before an
        activity&apos;s date applies. Changing the profile deterministically
        rebuilds every load trend from the earliest activity.
      </p>

      {history.isPending ? (
        <p role="status" className="mt-6">
          Loading profile…
        </p>
      ) : history.isError ? (
        <p role="alert" className="mt-6 text-rose-300">
          Could not load the profile: {String(history.error)}
        </p>
      ) : (
        <ProfileHistory
          entries={history.data}
          deleting={remove.isPending}
          onDelete={(date) => remove.mutate(date)}
        />
      )}

      <ProfileForm
        saving={upsert.isPending}
        error={upsert.isError ? String(upsert.error) : undefined}
        onSave={(entry) => upsert.mutate(entry)}
      />

      {seed.isPending ? null : seed.isError ? (
        <p role="alert" className="mt-6 text-rose-300">
          Could not load the seed: {String(seed.error)}
        </p>
      ) : (
        <SeedEditor
          seed={seed.data ?? null}
          saving={saveSeed.isPending || clearSeed.isPending}
          error={
            saveSeed.isError
              ? String(saveSeed.error)
              : clearSeed.isError
                ? String(clearSeed.error)
                : undefined
          }
          onSave={(value) => saveSeed.mutate(value)}
          onClear={() => clearSeed.mutate()}
        />
      )}
    </section>
  );
}

function ProfileHistory({
  entries,
  deleting,
  onDelete,
}: {
  entries: AthleteProfileEntry[];
  deleting: boolean;
  onDelete: (effectiveDate: string) => void;
}) {
  if (entries.length === 0) {
    return (
      <p className="mt-6 rounded-3xl border border-white/10 bg-white/[0.035] p-6 text-sm text-stone-400">
        No profile entries yet. Add your resting and max heart rate to unlock
        HR-reserve TRIMP and zone metrics.
      </p>
    );
  }
  return (
    <ul className="mt-6 space-y-3" aria-label="Profile history">
      {entries.map((entry) => (
        <li
          key={entry.effectiveDate}
          className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm text-stone-400">
                Effective from {entry.effectiveDate}
              </p>
              <p className="mt-1 font-semibold">
                Rest {entry.restingHrBpm} · Max {entry.maxHrBpm} bpm
              </p>
              <p className="mt-1 text-sm text-stone-400">
                Zones ≤ {entry.zone1MaxBpm} / {entry.zone2MaxBpm} /{" "}
                {entry.zone3MaxBpm} / {entry.zone4MaxBpm} bpm ·{" "}
                {entry.cadenceUnit === "steps" ? "steps/min" : "strides/min"}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => onDelete(entry.effectiveDate)}
            >
              Delete
            </Button>
          </div>
        </li>
      ))}
    </ul>
  );
}

function ProfileForm({
  saving,
  error,
  onSave,
}: {
  saving: boolean;
  error: string | undefined;
  onSave: (entry: AthleteProfileEntry) => void;
}) {
  const [form, setForm] = useState<ProfileFormState>(EMPTY_FORM);

  function update<K extends keyof ProfileFormState>(
    key: K,
    value: ProfileFormState[K],
  ) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    onSave({
      effectiveDate: form.effectiveDate,
      restingHrBpm: Number(form.restingHrBpm),
      maxHrBpm: Number(form.maxHrBpm),
      zone1MaxBpm: Number(form.zone1MaxBpm),
      zone2MaxBpm: Number(form.zone2MaxBpm),
      zone3MaxBpm: Number(form.zone3MaxBpm),
      zone4MaxBpm: Number(form.zone4MaxBpm),
      cadenceUnit: form.cadenceUnit,
    });
  }

  const numberFields: Array<
    [Exclude<keyof ProfileFormState, "effectiveDate" | "cadenceUnit">, string]
  > = [
    ["restingHrBpm", "Resting HR (bpm)"],
    ["maxHrBpm", "Max HR (bpm)"],
    ["zone1MaxBpm", "Zone 1 up to (bpm)"],
    ["zone2MaxBpm", "Zone 2 up to (bpm)"],
    ["zone3MaxBpm", "Zone 3 up to (bpm)"],
    ["zone4MaxBpm", "Zone 4 up to (bpm)"],
  ];

  return (
    <form
      onSubmit={submit}
      aria-label="Add or update a profile entry"
      className="mt-8 space-y-4 rounded-3xl border border-white/10 bg-white/[0.035] p-6"
    >
      <h2 className="text-lg font-bold">Add or update an entry</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Effective date</span>
          <input
            type="date"
            required
            value={form.effectiveDate}
            onChange={(event) => update("effectiveDate", event.target.value)}
            className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
          />
        </label>
        {numberFields.map(([key, label]) => (
          <label key={key} className="flex flex-col gap-2 text-sm">
            <span className="font-medium">{label}</span>
            <input
              type="number"
              required
              min={1}
              inputMode="numeric"
              value={form[key]}
              onChange={(event) => update(key, event.target.value)}
              className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
            />
          </label>
        ))}
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Cadence unit</span>
          <select
            value={form.cadenceUnit}
            onChange={(event) =>
              update(
                "cadenceUnit",
                event.target.value as ProfileFormState["cadenceUnit"],
              )
            }
            className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
          >
            <option value="strides">Strides/min (Zepp raw)</option>
            <option value="steps">Steps/min</option>
          </select>
        </label>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      ) : null}
      <p className="text-xs leading-5 text-stone-500">
        Max must exceed resting, and zones must increase strictly between them,
        ending at or below max. Values are validated on save.
      </p>
      <Button type="submit" disabled={saving}>
        {saving ? "Saving…" : "Save profile entry"}
      </Button>
    </form>
  );
}

function SeedEditor({
  seed,
  saving,
  error,
  onSave,
  onClear,
}: {
  seed: LoadSeed | null;
  saving: boolean;
  error: string | undefined;
  onSave: (seed: LoadSeed) => void;
  onClear: () => void;
}) {
  const [date, setDate] = useState("");
  const [ctl, setCtl] = useState("");
  const [atl, setAtl] = useState("");

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave({
          effectiveDate: date,
          ctl: Number(ctl),
          atl: Number(atl),
        });
      }}
      aria-label="CTL seed"
      className="mt-8 space-y-4 rounded-3xl border border-white/10 bg-white/[0.035] p-6"
    >
      <h2 className="text-lg font-bold">Optional CTL seed</h2>
      <p className="text-sm leading-6 text-stone-400">
        Without a seed the series starts from a clearly labeled zero-history
        estimate. Provide a dated (CTL, ATL) pair if you bring known fitness.
      </p>
      {seed ? (
        <p className="text-sm text-lime-200">
          Active seed: CTL {seed.ctl.toFixed(1)} / ATL {seed.atl.toFixed(1)}{" "}
          from {seed.effectiveDate}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Effective date</span>
          <input
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
          />
        </label>
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Seed CTL</span>
          <input
            type="number"
            required
            min={0}
            step="0.1"
            value={ctl}
            onChange={(event) => setCtl(event.target.value)}
            className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
          />
        </label>
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">Seed ATL</span>
          <input
            type="number"
            required
            min={0}
            step="0.1"
            value={atl}
            onChange={(event) => setAtl(event.target.value)}
            className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
          />
        </label>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-rose-300">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save seed"}
        </Button>
        {seed ? (
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClear}
          >
            Remove seed
          </Button>
        ) : null}
      </div>
    </form>
  );
}
