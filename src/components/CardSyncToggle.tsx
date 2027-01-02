import { useAtomValue, useSetAtom } from "jotai";
import { RefreshCw } from "lucide-react";
import { deviceStatusAtom } from "@/stores/device";
import { cardSyncRequestAtom, isCardSyncingAtom } from "@/stores/cardSync";

interface CardSyncToggleProps {
  enabled: boolean;
  onChange: (enabled: boolean) => void;
}

/** Switch in the editor: keep this collection on the card. */
export function CardSyncToggle({ enabled, onChange }: CardSyncToggleProps) {
  const device = useAtomValue(deviceStatusAtom);
  const isSyncing = useAtomValue(isCardSyncingAtom);
  const requestSync = useSetAtom(cardSyncRequestAtom);

  return (
    <div className="card-sync-toggle">
      <label className="card-sync-toggle__label">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(event) => onChange(event.target.checked)}
        />
        Sync to card
      </label>
      {enabled &&
        (device.connected ? (
          <button
            className="btn btn--ghost btn--sm"
            onClick={() => requestSync((n) => n + 1)}
            disabled={isSyncing}
          >
            <RefreshCw size={14} className={isSyncing ? "spin" : ""} />
            Sync now
          </button>
        ) : (
          <span className="card-sync-toggle__hint" title="Written when you insert the card">
            No card
          </span>
        ))}
    </div>
  );
}
