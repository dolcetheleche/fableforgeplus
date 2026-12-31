import { atom } from "jotai";

/** "classic" = original box (MKI01/), "plus" = FABA+ microSD card (PLAYER/). */
export type DeviceKind = "classic" | "plus";

export interface DeviceStatus {
  connected: boolean;
  mountpoint?: string;
  kind?: DeviceKind;
}

export interface SlotInfo {
  index: number;
  name: string;
  characterName?: string;
  trackCount: number;
  exists: boolean;
  nfcPayload?: string;
}

/** A figure on the device that FableForge didn't write, such as an official one. */
export interface DeviceFigure {
  figureId: string;
  nfcPayload: string;
  trackCount: number;
}

export interface WriteProgress {
  current: number;
  total: number;
  trackName: string;
  status: "idle" | "encoding" | "writing" | "done" | "error";
}

export const deviceStatusAtom = atom<DeviceStatus>({ connected: false });

export const deviceSlotsAtom = atom<SlotInfo[]>([]);

export const writeProgressAtom = atom<WriteProgress>({
  current: 0,
  total: 0,
  trackName: "",
  status: "idle",
});
