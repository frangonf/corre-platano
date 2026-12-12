import { formatDecimal } from "@/lib/locale";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { WorkspaceBackLink } from "@/features/layout/WorkspaceLayout";
import { formatLocalDate } from "@/lib/date";
import type {
  AthleteProfileEntry,
  LoadSeed,
  MetricsApi,
} from "@/lib/tauri-metrics";
import { m } from "@/paraglide/messages.js";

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
      <WorkspaceBackLink to="/settings">
        {m.settings_profile_back_link()}
      </WorkspaceBackLink>
      <h1 className="mt-6 text-3xl font-black">{m.settings_profile_title()}</h1>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-stone-400">
        {m.settings_profile_description()}
      </p>

      {history.isPending ? (
        <p role="status" className="mt-6">
          {m.settings_profile_loading()}
        </p>
      ) : history.isError ? (
        <ErrorNotice detail={String(history.error)} />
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
        <ErrorNotice detail={String(seed.error)} />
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

function ErrorNotice({ detail }: { detail: string }) {
  return (
    <div role="alert" className="mt-6 text-sm text-red-300">
      <p>{m.common_error_generic()}</p>
      <details>
        <summary>{m.common_technical_details()}</summary>
        <pre className="whitespace-pre-wrap">{detail}</pre>
      </details>
    </div>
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
        {m.settings_profile_empty()}
      </p>
    );
  }
  return (
    <ul
      className="mt-6 space-y-3"
      aria-label={m.settings_profile_history_label()}
    >
      {entries.map((entry) => (
        <li
          key={entry.effectiveDate}
          className="rounded-3xl border border-white/10 bg-white/[0.035] p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p className="text-sm text-stone-400">
                {m.settings_profile_entry_effective_from({
                  date: formatLocalDate(entry.effectiveDate),
                })}
              </p>
              <p className="mt-1 font-semibold">
                {m.settings_profile_entry_heart_rates({
                  resting: entry.restingHrBpm,
                  max: entry.maxHrBpm,
                })}
              </p>
              <p className="mt-1 text-sm text-stone-400">
                {m.settings_profile_entry_zones({
                  zone1: entry.zone1MaxBpm,
                  zone2: entry.zone2MaxBpm,
                  zone3: entry.zone3MaxBpm,
                  zone4: entry.zone4MaxBpm,
                  cadence:
                    entry.cadenceUnit === "steps"
                      ? m.settings_profile_unit_steps()
                      : m.settings_profile_unit_strides(),
                })}
              </p>
            </div>
            <Button
              variant="outline"
              disabled={deleting}
              onClick={() => onDelete(entry.effectiveDate)}
            >
              {m.settings_profile_delete_button()}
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
    [
      Exclude<keyof ProfileFormState, "effectiveDate" | "cadenceUnit">,
      () => string,
    ]
  > = [
    ["restingHrBpm", m.settings_profile_field_resting_hr],
    ["maxHrBpm", m.settings_profile_field_max_hr],
    ["zone1MaxBpm", m.settings_profile_field_zone1],
    ["zone2MaxBpm", m.settings_profile_field_zone2],
    ["zone3MaxBpm", m.settings_profile_field_zone3],
    ["zone4MaxBpm", m.settings_profile_field_zone4],
  ];

  return (
    <form
      onSubmit={submit}
      aria-label={m.settings_profile_form_label()}
      className="mt-8 space-y-4 rounded-3xl border border-white/10 bg-white/[0.035] p-6"
    >
      <h2 className="text-lg font-bold">{m.settings_profile_form_title()}</h2>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">
            {m.settings_profile_field_effective_date()}
          </span>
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
            <span className="font-medium">{label()}</span>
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
          <span className="font-medium">
            {m.settings_profile_field_cadence_unit()}
          </span>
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
            <option value="strides">
              {m.settings_profile_unit_option_strides()}
            </option>
            <option value="steps">
              {m.settings_profile_unit_option_steps()}
            </option>
          </select>
        </label>
      </div>
      {error ? (
        <div role="alert" className="text-sm text-red-300">
          <p>{m.common_error_generic()}</p>
          <details>
            <summary>{m.common_technical_details()}</summary>
            <pre className="whitespace-pre-wrap">{error}</pre>
          </details>
        </div>
      ) : null}
      <p className="text-xs leading-5 text-stone-400">
        {m.settings_profile_validation_hint()}
      </p>
      <Button type="submit" disabled={saving}>
        {saving
          ? m.settings_profile_saving()
          : m.settings_profile_save_button()}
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
      aria-label={m.settings_profile_seed_form_label()}
      className="mt-8 space-y-4 rounded-3xl border border-white/10 bg-white/[0.035] p-6"
    >
      <h2 className="text-lg font-bold">{m.settings_profile_seed_title()}</h2>
      <p className="text-sm leading-6 text-stone-400">
        {m.settings_profile_seed_description()}
      </p>
      {seed ? (
        <p className="text-sm text-stone-400">
          {m.settings_profile_seed_active({
            ctl: formatDecimal(seed.ctl, 1),
            atl: formatDecimal(seed.atl, 1),
            date: formatLocalDate(seed.effectiveDate),
          })}
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-3">
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">
            {m.settings_profile_field_effective_date()}
          </span>
          <input
            type="date"
            required
            value={date}
            onChange={(event) => setDate(event.target.value)}
            className="h-11 rounded-xl border border-white/15 bg-stone-900 px-4 text-stone-50 focus-visible:ring-2 focus-visible:ring-yellow-300 focus-visible:outline-none"
          />
        </label>
        <label className="flex flex-col gap-2 text-sm">
          <span className="font-medium">
            {m.settings_profile_seed_ctl_label()}
          </span>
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
          <span className="font-medium">
            {m.settings_profile_seed_atl_label()}
          </span>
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
        <div role="alert" className="text-sm text-red-300">
          <p>{m.common_error_generic()}</p>
          <details>
            <summary>{m.common_technical_details()}</summary>
            <pre className="whitespace-pre-wrap">{error}</pre>
          </details>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={saving}>
          {saving
            ? m.settings_profile_saving()
            : m.settings_profile_seed_save_button()}
        </Button>
        {seed ? (
          <Button
            type="button"
            variant="outline"
            disabled={saving}
            onClick={onClear}
          >
            {m.settings_profile_seed_clear_button()}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
