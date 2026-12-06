import { Button } from "@/components/ui/button";
import type { CoachProposal, CoachProposalChange } from "@/lib/coach";
import { m } from "@/paraglide/messages.js";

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
  const sport =
    typeof after?.sport === "string"
      ? after.sport
      : m.coach_proposal_change_sport_fallback();
  const date =
    typeof after?.localDate === "string"
      ? after.localDate
      : typeof before?.localDate === "string"
        ? before.localDate
        : m.coach_proposal_change_date_fallback();
  const title =
    typeof after?.title === "string"
      ? after.title
      : typeof before?.title === "string"
        ? before.title
        : undefined;
  const target = [date, sport, title].filter(Boolean).join(" · ");
  switch (change.operation) {
    case "create":
      return m.coach_proposal_change_create({ target });
    case "update":
      return m.coach_proposal_change_update({ target });
    case "move": {
      const fromDate =
        typeof before?.localDate === "string"
          ? before.localDate
          : m.coach_proposal_change_from_date_fallback();
      return m.coach_proposal_change_move({ sport, fromDate, toDate: date });
    }
    case "delete":
      return m.coach_proposal_change_delete({ target });
  }
}

const STATUS_LABELS: Record<CoachProposal["status"], () => string> = {
  pending: m.coach_proposal_status_pending,
  accepted: m.coach_proposal_status_accepted,
  rejected: m.coach_proposal_status_rejected,
  abandoned: m.coach_proposal_status_abandoned,
  undone: m.coach_proposal_status_undone,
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
      aria-label={m.coach_proposal_label()}
      className="rounded-2xl border border-yellow-300/30 bg-yellow-300/[0.06] p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-yellow-100">
          {m.coach_proposal_heading()}
        </h3>
        <span
          className="rounded-full border border-white/15 px-2.5 py-0.5 text-xs text-stone-300"
          data-status={proposal.status}
        >
          {STATUS_LABELS[proposal.status]()}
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
        {m.coach_proposal_preview_note({
          revision: proposal.baseCalendarRevision,
        })}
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
              aria-label={m.coach_proposal_accept_label()}
            >
              {m.coach_proposal_accept()}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={onReject}
              aria-label={m.coach_proposal_reject_label()}
            >
              {m.coach_proposal_reject()}
            </Button>
          </>
        ) : null}
        {accepted ? (
          <Button
            variant="outline"
            disabled={busy}
            onClick={onUndo}
            aria-label={m.coach_proposal_undo_label()}
          >
            {m.coach_proposal_undo()}
          </Button>
        ) : null}
      </div>
    </section>
  );
}
