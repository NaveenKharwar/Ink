import { useEffect, useState } from "react";
import {
  clearReloadHandoff,
  collectMissedReleases,
  compareSemver,
  createVersionMonitor,
  currentAppVersion,
  fetchAllReleaseNotes,
  fetchDeployedVersion,
  flushAndReload,
  parseSemver,
  peekReloadHandoff,
  readLastSeenVersion,
  saveReloadHandoff,
  triggerReload,
  writeLastSeenVersion,
  type ReleaseEntry,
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
 * plain-language release notes for every version missed since their last visit.
 */
export function UpdateNotice({ userId }: Props) {
  const [runningVersion, setRunningVersion] = useState<string | null>(null);
  const [nextVersion, setNextVersion] = useState<string | null>(null);
  const [dismissedUpdate, setDismissedUpdate] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveBlocked, setSaveBlocked] = useState<"unsynced" | "error" | null>(null);

  const [updatedFrom, setUpdatedFrom] = useState<ReloadHandoff | null>(null);
  const [releases, setReleases] = useState<ReleaseEntry[]>([]);
  const [loadingNotes, setLoadingNotes] = useState(false);

  // Resolve the running version from uncached `/version.json` on mount so CDN
  // caching on `/config.js` cannot leave the page reporting a stale version after reload.
  useEffect(() => {
    let live = true;
    fetchDeployedVersion()
      .then((v) => {
        if (live) setRunningVersion(v ?? currentAppVersion());
      })
      .catch(() => {
        if (live) setRunningVersion(currentAppVersion());
      });
    return () => {
      live = false;
    };
  }, []);

  // Show release notes for every version since the writer's last seen version,
  // regardless of whether they clicked Reload Ink, refreshed manually, or signed back in later.
  useEffect(() => {
    if (!runningVersion || !userId) return;

    const handoff = peekReloadHandoff(runningVersion, sessionStorage, import.meta.env.DEV);
    const lastSeen = readLastSeenVersion(userId);

    let fromVersion: string | null = null;
    let toVersion = runningVersion;

    if (handoff) {
      fromVersion =
        lastSeen && parseSemver(lastSeen) && parseSemver(handoff.from) && compareSemver(handoff.from, lastSeen) > 0
          ? lastSeen
          : handoff.from;
      toVersion = handoff.to;
    } else if (lastSeen === null) {
      // First tracked visit for this writer on this device: record the current version quietly.
      writeLastSeenVersion(userId, runningVersion);
      return;
    } else if (parseSemver(lastSeen) && parseSemver(runningVersion) && compareSemver(runningVersion, lastSeen) > 0) {
      fromVersion = lastSeen;
      toVersion = runningVersion;
    } else {
      return;
    }

    let live = true;
    setUpdatedFrom({ from: fromVersion, to: toVersion });
    setLoadingNotes(true);
    void fetchAllReleaseNotes().then((allNotes) => {
      if (!live) return;
      const missed = collectMissedReleases(allNotes, fromVersion, toVersion);
      if (missed.length > 0) {
        setReleases(missed);
      } else {
        const direct = allNotes[toVersion];
        setReleases(direct && direct.length > 0 ? [{ version: toVersion, notes: direct }] : []);
      }
      setLoadingNotes(false);
      clearReloadHandoff();
    });

    return () => {
      live = false;
    };
  }, [runningVersion, userId]);

  useEffect(() => {
    if (!runningVersion || !import.meta.env.DEV) return;
    const simulated = new URLSearchParams(window.location.search).get("simulateUpdate");
    if (simulated && simulated !== runningVersion) {
      setNextVersion(simulated);
    }
  }, [runningVersion]);

  useEffect(() => {
    if (!runningVersion) return;
    const monitor = createVersionMonitor({
      currentVersion: runningVersion,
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

    timer = setTimeout(() => void run(), monitor.nextDelayMs());
    document.addEventListener("visibilitychange", onWake);
    window.addEventListener("online", onWake);

    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onWake);
      window.removeEventListener("online", onWake);
    };
  }, [runningVersion]);

  const dismissNotes = () => {
    if (updatedFrom) {
      writeLastSeenVersion(userId, updatedFrom.to);
    }
    clearReloadHandoff();
    setUpdatedFrom(null);
    setReleases([]);
    setLoadingNotes(false);
  };

  useEffect(() => {
    if (!updatedFrom || (nextVersion && !dismissedUpdate)) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") dismissNotes();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [updatedFrom, nextVersion, dismissedUpdate]);

  const performReload = () => {
    if (import.meta.env.DEV) {
      const url = new URL(window.location.href);
      if (url.searchParams.has("simulateUpdate")) {
        url.searchParams.delete("simulateUpdate");
        window.location.replace(url.toString());
        return;
      }
    }
    triggerReload();
  };

  const onReload = async () => {
    if (!runningVersion || !nextVersion || saving) return;
    setSaveBlocked(null);
    setSaving(true);
    const outcome = await flushAndReload({
      userId,
      buffer,
      syncAll: (id) => sync.syncAll(id),
      fromVersion: runningVersion,
      toVersion: nextVersion,
      reload: performReload
    });
    if (outcome !== "reloaded") {
      setSaving(false);
      setSaveBlocked(outcome);
    }
  };

  const onReloadAnyway = () => {
    if (!runningVersion || !nextVersion) return;
    saveReloadHandoff({ from: runningVersion, to: nextVersion });
    performReload();
  };

  if (nextVersion && runningVersion && !dismissedUpdate) {
    return (
      <aside
        role="status"
        aria-live="polite"
        className="absolute right-4 bottom-4 left-4 z-30 rounded-panel border border-line-strong bg-surface px-3.5 py-3 font-sans text-ink shadow-[0_8px_24px_rgba(0,0,0,0.10)] wide:right-6 wide:bottom-[var(--ink-toolbar-clearance,24px)] wide:left-auto wide:min-w-[260px] wide:max-w-[min(320px,calc(100%-48px))] [[data-theme='dark']_&]:border-white/15"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[13px] leading-5 font-medium">A newer version of Ink is ready</div>
            <div className="mt-0.5 text-[12px] text-ink-muted">
              {runningVersion} → {nextVersion}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setDismissedUpdate(true)}
            aria-label="Dismiss update notice"
            className="-mt-1 -mr-1.5 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <CloseIcon />
          </button>
        </div>
        {saveBlocked ? (
          <div className="mt-2.5 border-t border-line pt-2.5">
            <p className="m-0 text-[12px] leading-4 text-ink-muted">
              {saveBlocked === "error"
                ? "Could not check local saves. Your writing stays on this device."
                : "Your writing is kept on this device and will finish syncing after reload."}
            </p>
            <div className="mt-2 flex items-center gap-4">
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
                  "Try again"
                )}
              </button>
              <button
                type="button"
                onClick={onReloadAnyway}
                className="w-fit cursor-pointer border-0 bg-transparent p-0 font-sans text-[12px] font-medium text-ink-muted underline underline-offset-4 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              >
                Reload anyway
              </button>
            </div>
          </div>
        ) : (
          <div className="mt-2 flex items-center justify-end">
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
            onClick={dismissNotes}
            aria-label="Close"
            className="flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent text-ink-muted hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          >
            <CloseIcon />
          </button>
        </div>
        {loadingNotes ? (
          <div className="flex items-center gap-2 py-1 text-[13px] text-ink-muted">
            <Loader size={14} label="Loading release notes" />
            <span>Loading what changed…</span>
          </div>
        ) : releases.length === 1 ? (
          <ul className="m-0 flex max-h-[50vh] list-disc flex-col gap-2 overflow-y-auto pl-4 text-[13px] leading-5">
            {releases[0]!.notes.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        ) : releases.length > 1 ? (
          <div className="flex max-h-[50vh] flex-col overflow-y-auto pr-1">
            {releases.map((release, index) => (
              <section
                key={release.version}
                className={index > 0 ? "mt-3 border-t border-line pt-3" : undefined}
              >
                <h3 className="m-0 mb-1.5 text-[12px] font-medium text-ink-muted">{release.version}</h3>
                <ul className="m-0 flex list-disc flex-col gap-1.5 pl-4 text-[13px] leading-5">
                  {release.notes.map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        ) : (
          <p className="m-0 text-[13px] leading-5 text-ink-muted">Ink updated to {updatedFrom.to}.</p>
        )}
      </aside>
    );
  }

  return null;
}
