import { Button } from "@/components/ui/button";
import type { CoachProposal, CoachProposalChange } from "@/lib/coach";

type ProposalCardProps = {
  proposal: CoachProposal;
  busy?: boolean | undefined;
  error?: string | undefined;
  onAccept?: (() => void) | undefined;
  onReject?: (() => void) | undefined;
  onUndo?: (() => void) | undefined;
};

function parseJson(value?: string | null): Record<string, unknown> | undefined {
  if (!value) return undefined;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : undefined;
  } catch {
    return undefined;
  }
}

function changeSummary(change: CoachProposalChange): string {
  const after = parseJson(change.afterJson);
  const before = parseJson(change.beforeJson);
  const sport = typeof after?.sport === "string" ? after.sport : "session";
  const date =
    typeof after?.localDate === "string"
      ? after.localDate
      : typeof before?.localDate === "string"
        ? before.localDate
        : "unscheduled";
  const title =
    typeof after?.title === "string"
      ? after.title
      : typeof before?.title === "string"
        ? before.title
        : undefined;
  const target = [date, sport, title].filter(Boolean).join(" · ");
  switch (change.operation) {
    case "create":
      return `Create ${target}`;
    case "update":
      return `Update ${target}`;
    case "move": {
      const fromDate =
        typeof before?.localDate === "string"
          ? before.localDate
          : "current date";
      return `Move ${sport} from ${fromDate} to ${date}`;
    }
    case "delete":
      return `Delete ${target}`;
  }
}

const STATUS_LABELS: Record<CoachProposal["status"], string> = {
  pending: "Awaiting your review",
  accepted: "Accepted",
  rejected: "Rejected",
  abandoned: "Abandoned",
  undone: "Undone",
};

export function ProposalCard({
  proposal,
  busy,
  error,
  onAccept,
  onReject,
  onUndo,
}: ProposalCardProps) {
  const pending = proposal.status === "pending";
  const accepted = proposal.status === "accepted";
  return (
    <section
      aria-label="Planner proposal"
      className="rounded-2xl border border-yellow-300/30 bg-yellow-300/[0.06] p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-yellow-100">
          Proposed plan changes
        </h3>
        <span
          className="rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-stone-300"
          data-status={proposal.status}
        >
          {STATUS_LABELS[proposal.status]}
        </span>
      </header>
      <p className="mt-2 text-sm leading-6 text-stone-200">
        {proposal.rationale}
      </p>
      <ul className="mt-3 space-y-2">
        {proposal.changes.map((change) => (
          <li
            key={change.id}
            className="rounded-xl border border-white/10 bg-stone-900/70 p-3"
          >
            <p className="text-sm font-medium text-stone-100">
              {changeSummary(change)}
            </p>
            <p className="mt-1 text-xs leading-5 text-stone-400">
              {change.reason}
            </p>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-stone-500">
        Preview only. Accepting applies all changes atomically against calendar
        revision {proposal.baseCalendarRevision}; undo preserves unrelated later
        edits.
      </p>
      {error ? (
        <p role="alert" className="mt-2 text-xs text-red-300">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {pending ? (
          <>
            <Button
              disabled={busy}
              onClick={onAccept}
              aria-label="Accept proposal"
            >
              Accept
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={onReject}
              aria-label="Reject proposal"
            >
              Reject
            </Button>
          </>
        ) : null}
        {accepted ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={onUndo}
            aria-label="Undo proposal"
          >
            Undo changes
          </Button>
        ) : null}
      </div>
    </section>
  );
}
