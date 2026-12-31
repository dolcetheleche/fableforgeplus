import { useEffect, useState } from "react";
import { useAtom } from "jotai";
import { AlertTriangle, CheckCircle2, Loader2, QrCode, X } from "lucide-react";
import { cardSyncAtom, type SyncedFigure } from "@/stores/cardSync";
import { NfcQrDialog } from "@/components/NfcQrDialog";

const HIDE_DELAY_MS = 6000;

function summary(added: SyncedFigure[], updated: SyncedFigure[]): string {
  if (added.length + updated.length === 0) return "The card is up to date.";
  const parts = [
    added.length > 0 && `${added.length} added`,
    updated.length > 0 && `${updated.length} updated`,
  ].filter(Boolean);
  return `Card synced: ${parts.join(", ")}.`;
}

/** Progress and result of the card sync, shown above every page. */
export function CardSyncBanner() {
  const [sync, setSync] = useAtom(cardSyncAtom);
  const [nfcPayload, setNfcPayload] = useState<string | null>(null);

  // Nothing left to do for the user: go away after a moment
  useEffect(() => {
    if (sync.status !== "done") return;
    if (sync.result.added.length > 0 || sync.result.problems.length > 0) return;
    const timer = setTimeout(() => setSync({ status: "idle" }), HIDE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [sync, setSync]);

  if (sync.status === "idle") return null;

  if (sync.status !== "done") {
    return (
      <div className="card-sync" role="status">
        <Loader2 size={16} className="spin" />
        <span>
          {sync.status === "checking"
            ? "Comparing your collections with the card…"
            : `Writing “${sync.name}” (${sync.current} of ${sync.total}). Don't remove the card.`}
        </span>
      </div>
    );
  }

  const { added, updated, problems } = sync.result;
  const wroteNothing = added.length + updated.length === 0;
  return (
    <div className={`card-sync ${problems.length > 0 ? "card-sync--problem" : ""}`} role="status">
      {problems.length > 0 ? <AlertTriangle size={16} /> : <CheckCircle2 size={16} />}
      <div className="card-sync__body">
        {(problems.length === 0 || !wroteNothing) && <p>{summary(added, updated)}</p>}
        {problems.map((problem) => (
          <p key={problem.name ?? "card"}>
            {problem.name && (
              <>
                <strong>{problem.name}</strong> was not written.{" "}
              </>
            )}
            {problem.reason}
          </p>
        ))}
        {added.length > 0 && (
          <div className="card-sync__tags">
            <span>New figures need an NFC tag:</span>
            {added.map((figure) => (
              <button
                key={figure.slot}
                className="btn btn--secondary btn--sm"
                onClick={() => setNfcPayload(figure.nfcPayload)}
              >
                <QrCode size={14} />
                {figure.name}
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        className="btn btn--ghost btn--icon btn--sm"
        onClick={() => setSync({ status: "idle" })}
        aria-label="Dismiss"
      >
        <X size={14} />
      </button>
      {nfcPayload && (
        <NfcQrDialog
          open
          onOpenChange={(open) => !open && setNfcPayload(null)}
          nfcPayload={nfcPayload}
        />
      )}
    </div>
  );
}
