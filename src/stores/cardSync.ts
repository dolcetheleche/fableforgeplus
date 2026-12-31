import { atom } from "jotai";

export interface SyncedFigure {
  name: string;
  slot: number;
  nfcPayload: string;
}

export interface SyncProblem {
  /** Missing if the problem is the card itself. */
  name?: string;
  reason: string;
}

export interface CardSyncResult {
  /** Figures that weren't on the card before. They need an NFC tag. */
  added: SyncedFigure[];
  updated: SyncedFigure[];
  problems: SyncProblem[];
}

export type CardSyncState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "writing"; name: string; current: number; total: number }
  | { status: "done"; result: CardSyncResult };

export const cardSyncAtom = atom<CardSyncState>({ status: "idle" });

/** True while the sync works on the card. Nothing else should change it then. */
export const isCardSyncingAtom = atom((get) => {
  const { status } = get(cardSyncAtom);
  return status === "checking" || status === "writing";
});

/** True while a figure is being written by hand, so the sync waits. */
export const manualWriteOpenAtom = atom(false);

/** Raise the number to ask for a sync now. */
export const cardSyncRequestAtom = atom(0);
