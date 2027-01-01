import { useCallback, useEffect, useMemo, useRef } from "react";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { backupService } from "@/services/backup";
import { getBackupTarget, getLastBackup, getLibraryData, setLastBackup } from "@/lib/store";
import {
  backupRequestAtom,
  backupStateAtom,
  backupTargetAtom,
  lastBackupAtom,
} from "@/stores/backup";
import { collectionsAtom } from "@/stores/collections";

/** Wait after an edit, so that several quick ones cause a single backup. */
const EDIT_DELAY_MS = 10_000;
/** Also catches what was missed while the server was off. */
const INTERVAL_MS = 10 * 60_000;

/** Backs up the library at the start, after edits, on request and regularly. */
export function useBackup(): void {
  const [target, setTarget] = useAtom(backupTargetAtom);
  const setState = useSetAtom(backupStateAtom);
  const setLast = useSetAtom(lastBackupAtom);
  const collections = useAtomValue(collectionsAtom);
  const request = useAtomValue(backupRequestAtom);
  const isRunning = useRef(false);
  const runAgain = useRef(false);

  useEffect(() => {
    getBackupTarget().then(setTarget).catch(console.error);
    getLastBackup().then(setLast).catch(console.error);
  }, [setTarget, setLast]);

  useEffect(() => {
    const unlisten = backupService.onProgress(({ current, total }) =>
      setState((state) => (state.status === "running" ? { status: "running", current, total } : state))
    );
    return () => {
      unlisten.then((stop) => stop()).catch(console.error);
    };
  }, [setState]);

  const run = useCallback(async () => {
    if (!target) return;
    if (isRunning.current) {
      runAgain.current = true;
      return;
    }
    isRunning.current = true;
    try {
      do {
        runAgain.current = false;
        const data = await getLibraryData();
        // A new computer is empty before the first restore, that is not worth a version
        if (data.collections.length === 0) {
          setState({ status: "idle" });
          continue;
        }
        setState({ status: "running", current: 0, total: 0 });
        const report = await backupService.run(target, data);
        const now = Date.now();
        setLast(now);
        await setLastBackup(now);
        setState({ status: "ok", missingFiles: report.missingFiles });
      } while (runAgain.current);
    } catch (error) {
      setState({ status: "failed", reason: String(error) });
    } finally {
      isRunning.current = false;
    }
  }, [target, setLast, setState]);

  // At the start, when a server is set up, and regularly
  useEffect(() => {
    if (!target) return;
    void run();
    const timer = setInterval(() => void run(), INTERVAL_MS);
    return () => clearInterval(timer);
  }, [target, run]);

  // Pages reload the collections often, only a real change is worth a backup
  const content = useMemo(() => JSON.stringify(collections), [collections]);
  const isFirst = useRef(true);
  useEffect(() => {
    if (isFirst.current) {
      isFirst.current = false;
      return;
    }
    const timer = setTimeout(() => void run(), EDIT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [content, run]);

  const handled = useRef(request);
  useEffect(() => {
    if (request === handled.current) return;
    handled.current = request;
    void run();
  }, [request, run]);
}
