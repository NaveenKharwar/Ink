import { useEffect, useState } from "react";
import {
  clearReloadHandoff,
  createVersionMonitor,
  currentAppVersion,
  fetchDeployedVersion,
  fetchReleaseNotes,
  flushAndReload,
  peekReloadHandoff,
  type ReloadHandoff
} from "../lib/appVersion";
import { buffer, sync } from "../lib/localSave";
import { Loader } from "../ui/Loader";
import { CloseIcon } from "./icons";

type Props = {
  userId: string;
};

/**
 * Quietly tells the writer when a newer deployed version of Ink is ready,
 * waits until locally buffered writing is saved before reloading, and shows
 * plain-language release notes right after reloading.
 */
export function UpdateNotice({ userId }: Props) {
  const currentVersion = currentAppVersion();
  const [nextVersion, setNextVersion] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveBlocked, setSaveBlocked] = useState(false);

  const [updatedFrom, setUpdatedFrom] = useState<ReloadHandoff | null>(() =>
    peekReloadHandoff(currentVersion, sessionStorage, import.meta.env.DEV)
  );
  const [releaseNotes, setReleaseNotes] = useState<string[]>([]);

  useEffect(() => {
    if (!updatedFrom) return;
    let live = true;
    void fetchReleaseNotes(updatedFrom.to).then((notes) => {
      if (!live) return;
      setReleaseNotes(notes);
      clearReloadHandoff();
    });
    return () => {
      live = false;
    };
  }, [updatedFrom]);

  useEffect(() => {
    if (!import.meta.env.DEV) return;
    const simulated = new URLSearchParams(window.location.search).get("simulateUpdate");
    if (simulated && simulated !== currentVersion) {
      setNextVersion(simulated);
    }
  }, [currentVersion]);

  useEffect(() => {
    const monitor = createVersionMonitor({
      currentVersion,
      fetchVersion: () => fetchDeployedVersion(),
      isOnline: () => navigator.onLine,
      onUpdateReady: (version) => setNextVersion(version)
    });

    let timer: ReturnType<typeof setTimeout> | undefined;
    let active = true;

    const schedule = () => {
      if (!active) return;
      clearTimeout(timer);
      timer = setTimeout(() => void run(), monitor.nextDelayMs());
    };

    const run = async () => {
      await monitor.check();
      schedule();
    };

    const onWake = () => {
      if (document.visibilityState !== "hidden" && navigator.onLine) {
        void run();
      }
    };

    void run();
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);

    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [currentVersion]);

  const onReload = async () => {
    if (!nextVersion || saving) return;
    setSaveBlocked(false);
    const pending = await buffer.unsynced(userId);
    if (pending.length > 0) setSaving(true);
    const outcome = await flushAndReload({
      userId,
      buffer,
      syncAll: (id) => sync.syncAll(id),
      fromVersion: currentVersion,
      toVersion: nextVersion,
      reload: () => {
        if (import.meta.env.DEV) {
          const url = new URL(window.location.href);
          if (url.searchParams.has("simulateUpdate")) {
            url.searchParams.delete("simulateUpdate");
            window.location.replace(url.toString());
            return;
          }
        }
        window.location.reload();
      }
    });
    if (outcome === "unsynced") {
      setSaving(false);
      setSaveBlocked(true);
    }
  };

  if (nextVersion) {
    return (
      <aside
        role="status"
        aria-live="polite"
        className="absolute right-4 bottom-4 left-4 z-30 rounded-panel border border-line-strong bg-surface px-3.5 py-2.5 font-sans text-ink shadow-[0_8px_24px_rgba(0,0,0,0.10)] wide:right-6 wide:bottom-[var(--ink-toolbar-clearance,24px)] wide:left-auto wide:min-w-[240px] wide:max-w-[min(300px,calc(100%-48px))] [[data-theme='dark']_&]:border-white/15"
      >
        <div className="text-[13px] leading-5 font-medium">A newer version of Ink is ready</div>
        <div className="mt-1 flex items-center justify-between gap-4">
          <span className="text-[12px] text-ink-muted">
            {currentVersion} → {nextVersion}
          </span>
          <button
            type="button"
            onClick={() => void onReload()}
            disabled={saving}
            className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 border-0 bg-transparent p-0 font-sans text-[12px] font-medium text-accent underline underline-offset-4 hover:opacity-80 disabled:cursor-default disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            {saving ? (
              <>
                <Loader size={13} label="Saving your writing" />
                <span>Saving…</span>
              </>
            ) : (
              "Reload Ink"
            )}
          </button>
        </div>
        {saveBlocked && (
          <p className="mt-1.5 mb-0 text-[12px] leading-4 text-ink-muted">
            Your writing is kept on this device. Reload once you’re back online.
          </p>
        )}
      </aside>
    );
  }

  if (updatedFrom) {
    return (
      <aside
        role="dialog"
        aria-label="What’s new in Ink"
        className="absolute right-4 bottom-4 left-4 z-30 rounded-panel border border-line-strong bg-surface p-5 font-sans text-ink shadow-[0_8px_24px_rgba(0,0,0,0.10)] wide:right-6 wide:bottom-[var(--ink-toolbar-clearance,24px)] wide:left-auto wide:w-[340px] wide:max-w-[calc(100%-48px)] [[data-theme='dark']_&]:border-white/15"
      >
        <div className="mb-3 flex items-start justify-between gap-3">
          <div>
            <h2 className="m-0 font-display text-[17px] font-normal">What’s new in Ink</h2>
            <div className="mt-0.5 text-[12px] text-ink-muted">
              Updated from {updatedFrom.from} to {updatedFrom.to}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setUpdatedFrom(null)}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <CloseIcon />
          </button>
        </div>
        {releaseNotes.length > 0 ? (
          <ul className="m-0 flex list-disc flex-col gap-2 pl-4 text-[13px] leading-5">
            {releaseNotes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : (
          <p className="m-0 text-[13px] leading-5 text-ink-muted">Ink updated to {updatedFrom.to}.</p>
        )}
      </aside>
    );
  }

  return null;
}
