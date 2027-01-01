import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { BackupTarget } from "@/stores/backup";
import type { LibraryData } from "@/lib/store";

export interface BackupReport {
  uploadedFiles: number;
  newVersion: boolean;
  missingFiles: string[];
}

export interface BackupVersion {
  key: string;
  createdAt: string;
}

export const backupService = {
  /** Check the connection. The keys are only saved if it works. */
  async connect(target: BackupTarget, accessKey: string, secretKey: string): Promise<void> {
    await invoke("backup_connect", { target, accessKey, secretKey });
  },

  /** Forget the keys. The backup on the server stays. */
  async disconnect(): Promise<void> {
    await invoke("backup_disconnect");
  },

  async run(target: BackupTarget, data: LibraryData): Promise<BackupReport> {
    return invoke<BackupReport>("backup_run", { target, data });
  },

  /** All versions on the server, newest first. */
  async getVersions(target: BackupTarget): Promise<BackupVersion[]> {
    return invoke<BackupVersion[]>("backup_versions", { target });
  },

  /** Download the files of a version and return its collections. Doesn't store them yet. */
  async restore(target: BackupTarget, key: string): Promise<LibraryData> {
    return invoke<LibraryData>("backup_restore", { target, key });
  },

  onProgress(callback: (progress: { current: number; total: number }) => void): Promise<UnlistenFn> {
    return listen<{ current: number; total: number }>("backup-progress", (event) =>
      callback(event.payload)
    );
  },
};
