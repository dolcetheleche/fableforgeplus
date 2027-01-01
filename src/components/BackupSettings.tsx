import { useState, type FormEvent } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { confirm } from "@tauri-apps/plugin-dialog";
import { Loader2, Server } from "lucide-react";
import { backupService, type BackupVersion } from "@/services/backup";
import { getCollections, getLibraryData, mergeLibraryData, setBackupTarget } from "@/lib/store";
import {
  backupRequestAtom,
  backupStateAtom,
  backupTargetAtom,
  lastBackupAtom,
  type BackupTarget,
} from "@/stores/backup";
import { collectionsAtom } from "@/stores/collections";
import { useToast } from "@/components/ToastProvider";

const formatTime = (time: string | number) =>
  new Date(time).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });

/** "192.168.30.95:7070" → "http://192.168.30.95:7070". Null if it is no address. */
export function parseEndpoint(text: string): string | null {
  const trimmed = text.trim();
  if (!trimmed || /\s/.test(trimmed)) return null;
  try {
    const url = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    return url.origin;
  } catch {
    return null;
  }
}

function ConnectForm() {
  const setTarget = useSetAtom(backupTargetAtom);
  const { show } = useToast();
  const [endpoint, setEndpoint] = useState("");
  const [bucket, setBucket] = useState("fableforge");
  const [region, setRegion] = useState("us-east-1");
  const [accessKey, setAccessKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const address = parseEndpoint(endpoint);
  const isComplete = address && bucket.trim() && region.trim() && accessKey.trim() && secretKey.trim();

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!address || !isComplete) return;
    setIsConnecting(true);
    setError(null);
    try {
      const target: BackupTarget = { endpoint: address, bucket: bucket.trim(), region: region.trim() };
      await backupService.connect(target, accessKey.trim(), secretKey.trim());
      await setBackupTarget(target);
      setTarget(target);
      show("Backup server connected", "success");
    } catch (e) {
      setError(String(e));
    } finally {
      setIsConnecting(false);
    }
  };

  const plain = { autoCapitalize: "none", autoCorrect: "off", spellCheck: false } as const;
  return (
    <form onSubmit={handleSubmit} className="backup-settings">
      <div className="backup-settings__form">
        <div className="form-group backup-settings__wide">
          <label className="form-label" htmlFor="backup-endpoint">Server address</label>
          <input id="backup-endpoint" className="form-input" value={endpoint} placeholder="http://192.168.1.20:7070"
            onChange={(e) => setEndpoint(e.target.value)} {...plain} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="backup-bucket">Bucket</label>
          <input id="backup-bucket" className="form-input" value={bucket}
            onChange={(e) => setBucket(e.target.value)} {...plain} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="backup-region">Region</label>
          <input id="backup-region" className="form-input" value={region}
            onChange={(e) => setRegion(e.target.value)} {...plain} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="backup-access">Access key</label>
          <input id="backup-access" className="form-input" type="password" autoComplete="off" value={accessKey}
            onChange={(e) => setAccessKey(e.target.value)} />
        </div>
        <div className="form-group">
          <label className="form-label" htmlFor="backup-secret">Secret key</label>
          <input id="backup-secret" className="form-input" type="password" autoComplete="off" value={secretKey}
            onChange={(e) => setSecretKey(e.target.value)} />
        </div>
      </div>
      {error && <p role="alert" className="backup-settings__error">{error}</p>}
      <div className="backup-settings__actions">
        <button type="submit" className="btn btn--primary btn--sm" disabled={!isComplete || isConnecting}>
          {isConnecting && <Loader2 size={14} className="spin" />}
          {isConnecting ? "Connecting…" : "Connect"}
        </button>
      </div>
    </form>
  );
}

function ConnectedBackup({ target }: { target: BackupTarget }) {
  const setTarget = useSetAtom(backupTargetAtom);
  const [state, setState] = useAtom(backupStateAtom);
  const last = useAtomValue(lastBackupAtom);
  const requestBackup = useSetAtom(backupRequestAtom);
  const setCollections = useSetAtom(collectionsAtom);
  const { show } = useToast();
  const [versions, setVersions] = useState<BackupVersion[] | null>(null);
  const [busy, setBusy] = useState<"versions" | "restore" | null>(null);
  const isBusy = busy !== null || state.status === "running";

  const handleShowVersions = async () => {
    setBusy("versions");
    try {
      setVersions(await backupService.getVersions(target));
    } catch (e) {
      show(String(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const handleRestore = async (version: BackupVersion) => {
    const confirmed = await confirm(
      `Go back to the version of ${formatTime(version.createdAt)}? Collections in it are replaced, others stay. The current state is backed up first.`,
      { title: "Restore backup", kind: "warning", okLabel: "Restore", cancelLabel: "Cancel" }
    );
    if (!confirmed) return;
    setBusy("restore");
    try {
      const current = await getLibraryData();
      if (current.collections.length > 0) await backupService.run(target, current);
      await mergeLibraryData(await backupService.restore(target, version.key));
      setCollections(await getCollections());
      setVersions(null);
      show("Backup restored", "success");
    } catch (e) {
      show(`Nothing was changed. ${e}`, "error");
    } finally {
      setBusy(null);
    }
  };

  const handleDisconnect = async () => {
    const confirmed = await confirm(
      "Stop backing up to this server? The backup that is already there stays.",
      { title: "Disconnect", kind: "warning", okLabel: "Disconnect", cancelLabel: "Cancel" }
    );
    if (!confirmed) return;
    await backupService.disconnect();
    await setBackupTarget(null);
    setTarget(null);
    setState({ status: "idle" });
  };

  return (
    <>
      <div className="registry-item">
        <div className="registry-item__info">
          <span className="registry-item__name">{target.endpoint}</span>
          <span className="registry-item__meta" role="status">
            {state.status === "running"
              ? state.total > 0
                ? `Backing up, file ${state.current} of ${state.total}`
                : "Backing up…"
              : last
                ? `Bucket ${target.bucket} · last backup ${formatTime(last)}`
                : `Bucket ${target.bucket} · no backup yet`}
          </span>
        </div>
      </div>
      {state.status === "failed" && (
        <p role="alert" className="backup-settings__error">
          The last backup failed. FableForge tries again every 10 minutes. {state.reason}
        </p>
      )}
      {state.status === "ok" && state.missingFiles.length > 0 && (
        <p role="alert" className="backup-settings__error">
          {state.missingFiles.length} files are missing on this computer and in the backup:{" "}
          {state.missingFiles.map((file) => file.split("/").pop()).join(", ")}
        </p>
      )}
      <div className="backup-settings__actions">
        <button className="btn btn--primary btn--sm" disabled={isBusy} onClick={() => requestBackup((n) => n + 1)}>
          Back up now
        </button>
        <button className="btn btn--secondary btn--sm" disabled={isBusy} onClick={handleShowVersions}>
          {busy === "versions" && <Loader2 size={14} className="spin" />}
          Restore…
        </button>
        <button className="btn btn--ghost btn--sm" disabled={isBusy} onClick={handleDisconnect}>
          Disconnect
        </button>
        {busy === "restore" && (
          <span className="backup-settings__hint" role="status">Restoring…</span>
        )}
      </div>
      {versions && (
        <div className="backup-settings__versions" aria-label="Versions">
          {versions.length === 0 && <p className="backup-settings__hint">There is no backup yet.</p>}
          {versions.map((version) => (
            <div key={version.key} className="registry-item">
              <span className="registry-item__name">{formatTime(version.createdAt)}</span>
              <button
                className="btn btn--secondary btn--sm"
                disabled={isBusy}
                onClick={() => handleRestore(version)}
                aria-label={`Restore the version of ${formatTime(version.createdAt)}`}
              >
                Restore
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

/** Settings card: automatic backup of the whole library to an S3 server. */
export function BackupSettings() {
  const target = useAtomValue(backupTargetAtom);
  return (
    <section className="card backup-settings" aria-labelledby="backup-title">
      <h2 id="backup-title" className="backup-settings__title">
        <Server size={18} />
        Backup
      </h2>
      <p className="backup-settings__hint">
        Saves all your collections with their audio and covers to your own S3 server, after every
        change. Old versions are kept and nothing on the server is deleted.
      </p>
      {target ? <ConnectedBackup target={target} /> : <ConnectForm />}
    </section>
  );
}
