import { atom } from "jotai";

/** Server and bucket of the library backup. The keys are in the system keychain. */
export interface BackupTarget {
  endpoint: string;
  region: string;
  bucket: string;
}

export type BackupState =
  | { status: "idle" }
  | { status: "running"; current: number; total: number }
  | { status: "ok"; missingFiles: string[] }
  | { status: "failed"; reason: string };

/** null while no backup is set up. */
export const backupTargetAtom = atom<BackupTarget | null>(null);
export const backupStateAtom = atom<BackupState>({ status: "idle" });
/** Time of the last successful backup, in milliseconds. */
export const lastBackupAtom = atom<number | null>(null);
/** Raise the number to ask for a backup now. */
export const backupRequestAtom = atom(0);
