import { useCallback, useEffect, useMemo, useRef } from "react";
import { useAtomValue, useSetAtom } from "jotai";
import { charactersToSync, syncCard } from "@/services/cardSync";
import { deviceService } from "@/services/device";
import { cardSyncAtom, cardSyncRequestAtom, manualWriteOpenAtom } from "@/stores/cardSync";
import type { CardSyncResult } from "@/stores/cardSync";
import { collectionsAtom } from "@/stores/collections";
import { deviceSlotsAtom, deviceStatusAtom } from "@/stores/device";

/** Wait after an edit, so that several quick ones cause a single sync. */
const EDIT_DELAY_MS = 2000;

const EMPTY: CardSyncResult = { added: [], updated: [], problems: [] };

/**
 * Keeps the card up to date with the synced collections: after an edit, on
 * request, and through the returned function when the card is inserted.
 */
export function useCardSync(): () => Promise<void> {
  const setState = useSetAtom(cardSyncAtom);
  const setSlots = useSetAtom(deviceSlotsAtom);
  const device = useAtomValue(deviceStatusAtom);
  const collections = useAtomValue(collectionsAtom);
  const request = useAtomValue(cardSyncRequestAtom);
  const manualWriteOpen = useAtomValue(manualWriteOpenAtom);

  const running = useRef<Promise<void> | null>(null);
  const runAgain = useRef(false);
  const blocked = useRef(manualWriteOpen);
  blocked.current = manualWriteOpen;

  const run = useCallback(async () => {
    let total = EMPTY;
    do {
      runAgain.current = false;
      try {
        const result = await syncCard(setState);
        if (!result) {
          setState({ status: "idle" });
          return;
        }
        total = {
          added: [...total.added, ...result.added],
          updated: [...total.updated, ...result.updated],
          problems: result.problems,
        };
      } catch (error) {
        total = { ...total, problems: [{ reason: String(error) }] };
      }
    } while (runAgain.current && !blocked.current);

    setState({ status: "done", result: total });
    if (total.added.length + total.updated.length > 0) {
      deviceService.getSlots().then(setSlots).catch(console.error);
    }
  }, [setSlots, setState]);

  const sync = useCallback((): Promise<void> => {
    if (blocked.current) {
      runAgain.current = true;
      return Promise.resolve();
    }
    if (running.current) {
      runAgain.current = true;
    } else {
      running.current = run().finally(() => {
        running.current = null;
      });
    }
    return running.current;
  }, [run]);

  // Pages reload the collections often, only a real change is worth a sync
  const content = useMemo(() => JSON.stringify(charactersToSync(collections)), [collections]);

  // Edits and requests while the card is in. Inserting it is handled by the caller.
  const connected = useRef(device.connected);
  connected.current = device.connected;
  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    const timer = setTimeout(() => {
      if (connected.current) void sync();
    }, EDIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [content, sync]);

  useEffect(() => {
    if (request > 0 && connected.current) void sync();
  }, [request, sync]);

  // Catch up on what was held back while a figure was written by hand
  useEffect(() => {
    if (!manualWriteOpen && runAgain.current && connected.current) void sync();
  }, [manualWriteOpen, sync]);

  return sync;
}
