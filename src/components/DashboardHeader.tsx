import { useState, type ReactNode } from "react";
import { skippedDetail, type useReplayLibrary } from "../lib/useReplayLibrary";
import { CloudSync } from "./CloudSync";
import { Dialog } from "./Dialog";

type Library = ReturnType<typeof useReplayLibrary>;

export function AppHeader({ children, isDemo }: { children?: ReactNode; isDemo?: boolean }) {
  return <header className="topbar">
    <div className="brand">
      <img src="/favicon.svg" alt="" />
      <h1>SSBM Stats</h1>
      {isDemo && <span className="tag">Demo data</span>}
    </div>
    {children}
  </header>;
}

function replayStatus(library: Library, online: boolean) {
  if (!online) return "Offline · local stats available";
  if (library.pickingFolder) return "Choosing folder…";
  if (library.visibleStatsProgress) {
    const { done, total } = library.visibleStatsProgress;
    return `Updating stats · ${done.toLocaleString()}/${total.toLocaleString()}`;
  }
  if (library.upgradingStats) return "Updating stats…";
  if (library.syncing) {
    const { done, total, pass } = library.syncing;
    if (!total) return "Scanning…";
    const operation = pass === "header" ? "Reading replays" : "Parsing replays";
    return `${operation} · ${done.toLocaleString()}/${total.toLocaleString()}`;
  }
  if (library.statsUpgradeBlocked) return "Saved-stat update paused";
  if (library.folderIssues.length) return "Folder access needed";
  if (library.hasStatsUpgradeFiles) return "Saved-stat update queued";
  if (library.needsStatsRefresh) return library.hasStatsInventory ? "Some replays need attention" : "Replay access needed";
  if (library.needsFolder) return "No folder connected";
  if (library.lastScanLabel) return `Scanned ${library.lastScanLabel}`;
  return library.isDemo ? null : "Local";
}

export function DashboardHeader({ library, online, installApp, onAccounts, onGuide, onReset }: {
  library: Library;
  online: boolean;
  installApp: (() => void) | null;
  onAccounts: () => void;
  onGuide: () => void;
  onReset: () => void;
}) {
  const [confirmReset, setConfirmReset] = useState(false);
  const { accounts, isDemo, folders, supportsFsAccess, failedReplayCount, syncSkipped } = library;
  const status = replayStatus(library, online);
  const attention = library.needsFolder || library.needsStatsRefresh || library.folderIssues.length > 0 || failedReplayCount > 0;
  const disabled = library.syncing !== null || library.pickingFolder;
  const folderCount = folders.length;
  const folderAction = !folderCount ? "Connect replay folder" : library.folderPermission === "granted"
    ? "Refresh" : folderCount > 1 ? "Reconnect folders" : "Reconnect folder";
  const skipped = syncSkipped ? syncSkipped.unreadable + syncSkipped.deferred : 0;
  const resetLabel = folderCount > 1 ? "Change folders" : "Change folder";

  return <AppHeader isDemo={isDemo}>
    <div className="library-header">
      <div className="library-summary">
        <b>{accounts.length === 1 ? accounts[0]?.label || accounts[0]?.code : `${accounts.length} accounts`}</b>
        {status && <span className={`app-state${!online ? " offline" : attention ? " warn" : ""}`}
          title={library.visibleStatsProgress ? "Games processed across the full update queue. Missing or unreadable replays are reported in Library." : undefined}>{status}</span>}
      </div>
      <details className="library-menu">
        <summary className={attention ? "attn" : undefined}>Library</summary>
        <div className="library-menu-content">
          {!isDemo && (
            <>
              {folderCount > 0 && <p title={folders.map(folder => folder.handle.name).join("\n")}>{folderCount} connected folder{folderCount === 1 ? "" : "s"}</p>}
              {(folderCount > 0 || supportsFsAccess) && (
                <button className="ghost" type="button" disabled={disabled} onClick={folderCount ? library.onRefresh : library.onConnectFolder}>{folderAction}</button>
              )}
              {(folderCount > 0 || !supportsFsAccess) && (
                <button className="ghost" type="button" disabled={disabled} onClick={library.onConnectFolder}>Add folder</button>
              )}
              <button className="ghost" type="button" disabled={disabled} onClick={library.onAddReplayFiles}>Add replay files</button>
              {library.needsStatsRefresh && (
                <p>{library.statsUpgradeRemaining.toLocaleString()} saved games need updated analysis. Reconnect folders or reselect files if their replays are unavailable.</p>
              )}
              {!library.syncing && failedReplayCount > 0 && (
                <p><b className="tag" title={skippedDetail({ failed: failedReplayCount, unreadable: 0, deferred: 0 })}>
                  {failedReplayCount.toLocaleString()} failed replay{failedReplayCount === 1 ? "" : "s"}
                </b><br />{skippedDetail({ failed: failedReplayCount, unreadable: 0, deferred: 0 })}</p>
              )}
              {!library.syncing && syncSkipped && skipped > 0 && <p>{skippedDetail({ ...syncSkipped, failed: 0 })}</p>}
            </>
          )}
          <CloudSync records={library.records} accounts={accounts} isDemo={isDemo} isParsing={library.busy}
            generation={library.generation} onPulled={library.onCloudPulled} />
          <button className="ghost" type="button" onClick={onAccounts}>My account</button>
          <button className="ghost" type="button" onClick={onGuide}>Metrics guide</button>
          {installApp && <button className="ghost" type="button" onClick={installApp}>Install app</button>}
          <button className="ghost" type="button" disabled={library.pickingFolder}
            onClick={isDemo ? onReset : () => setConfirmReset(true)}>{isDemo ? "Exit demo" : resetLabel}</button>
        </div>
      </details>
    </div>
    {confirmReset && (
      <Dialog title={resetLabel} onClose={() => setConfirmReset(false)}>
        <p>This clears saved stats and accounts from this browser and disconnects your folders. Your replay files and any cloud backups stay where they are.</p>
        <div className="acct-actions">
          <button className="ghost" type="button" onClick={() => setConfirmReset(false)}>Cancel</button>
          <button className="primary" type="button" onClick={() => { setConfirmReset(false); onReset(); }}>Clear local library</button>
        </div>
      </Dialog>
    )}
  </AppHeader>;
}
