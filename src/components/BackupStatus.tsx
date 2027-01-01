import { useAtomValue } from "jotai";
import { Link } from "react-router-dom";
import { Cloud, CloudAlert, CloudUpload } from "lucide-react";
import { backupStateAtom, backupTargetAtom, lastBackupAtom } from "@/stores/backup";

/** Line in the sidebar, so that a backup that stopped working doesn't go unnoticed. */
export function BackupStatus() {
  const target = useAtomValue(backupTargetAtom);
  const state = useAtomValue(backupStateAtom);
  const last = useAtomValue(lastBackupAtom);

  if (!target) return null;

  const failed = state.status === "failed";
  const Icon = failed ? CloudAlert : state.status === "running" ? CloudUpload : Cloud;
  const text = failed
    ? "Backup failed"
    : state.status === "running"
      ? "Backing up…"
      : last
        ? `Backed up ${new Date(last).toLocaleString([], { dateStyle: "short", timeStyle: "short" })}`
        : "No backup yet";

  return (
    <Link
      to="/settings"
      className={`backup-status ${failed ? "backup-status--failed" : ""}`}
      title={failed ? state.reason : undefined}
    >
      <Icon size={14} />
      {text}
    </Link>
  );
}
