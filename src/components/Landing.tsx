import { useRef } from "react";
import { GoogleG } from "./GoogleG";

interface Props {
  onPickDirectory: () => void;
  onPickFiles: (files: FileList, fromFolder?: boolean) => void;
  onDemo: () => void;
  /** Opens the scene-history tab, which needs no replays at all. */
  onBrowseHistory: () => void;
  /** Opens aggregate Community Lab data without requiring a replay folder. */
  onBrowseCommunity: () => void;
  /** Opens public replay-derived tournament data without requiring a replay folder. */
  onBrowseTournaments: () => void;
  supportsFsAccess: boolean;
  /** Non-null when cloud sync is configured: "sign in to restore" entry point. */
  onCloudSignIn: (() => void) | null;
  /** Null while idle; otherwise the number of cloud games fetched so far. */
  cloudRestoring: number | null;
  online: boolean;
  /** Chromium install prompt; null on unsupported/already-installed browsers. */
  onInstall: (() => void) | null;
}

export function Landing({
  onPickDirectory,
  onPickFiles,
  onDemo,
  onBrowseHistory,
  onBrowseCommunity,
  onBrowseTournaments,
  supportsFsAccess,
  onCloudSignIn,
  cloudRestoring,
  online,
  onInstall,
}: Props) {
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const isRestoring = cloudRestoring !== null;
  const pickFolder = supportsFsAccess ? onPickDirectory : () => folderInputRef.current?.click();

  return (
    <div className="landing">
      <div className="landing-brand" aria-label="SSBM Stats">
        <img src="/favicon.svg" alt="" aria-hidden="true" />
        <span>SSBM Stats</span>
      </div>
      <h1>
        Slippi replay stats, <span className="accent">parsed in your browser</span>
      </h1>
      <p className="sub">
        See your win rates, matchups, and execution trends from <span className="data">.slp</span> and{" "}
        <span className="data">.slpz</span> files. Your replays stay on this device.
      </p>
      <div className="cta-row">
        <button className="primary" onClick={pickFolder} disabled={isRestoring}>
          Select replay folder
        </button>
        <button className="ghost" onClick={onDemo} disabled={isRestoring}>
          Explore with demo data
        </button>
      </div>
      {isRestoring && (
        <p className="folder-scan-note" role="status">
          {cloudRestoring > 0 ? `Restoring ${cloudRestoring.toLocaleString()} games…` : "Restoring your stats…"}
        </p>
      )}
      <details className="landing-options">
        <summary>Other ways to start</summary>
        <div className="cta-row">
          <button className="ghost" onClick={() => filesInputRef.current?.click()} disabled={isRestoring}>
            Add replay files
          </button>
          {onCloudSignIn && (
            <button className="ghost" onClick={onCloudSignIn} disabled={isRestoring || !online}>
              <span className="btn-icon"><GoogleG size={15} /> Sign in with Google to restore</span>
            </button>
          )}
          {onInstall && <button className="ghost" onClick={onInstall}>Install app</button>}
        </div>
        <p className="folder-scan-note">
          Slippi normally saves replays in <span className="data">Documents\Slippi</span> on Windows and{" "}
          <span className="data">~/Slippi</span> on Mac and Linux. Import includes subfolders and counts duplicate games once.
          {!supportsFsAccess && " Select the folder again to import new replays in this browser."}
        </p>
      </details>
      <input
        ref={folderInputRef}
        type="file"
        multiple
        accept=".slp,.slpz"
        style={{ display: "none" }}
        // Non-standard attribute; enables folder selection in Chromium/Firefox/Safari.
        {...({ webkitdirectory: "" } as Record<string, string>)}
        onChange={(e) => {
          if (e.currentTarget.files) onPickFiles(e.currentTarget.files, true);
          e.currentTarget.value = "";
        }}
      />
      <input
        ref={filesInputRef}
        type="file"
        multiple
        accept=".slp,.slpz"
        style={{ display: "none" }}
        onChange={(e) => {
          if (e.currentTarget.files?.length) onPickFiles(e.currentTarget.files);
          e.currentTarget.value = "";
        }}
      />
      <section className="landing-aside" aria-labelledby="landing-explore">
        <h2 id="landing-explore">Explore without replays</h2>
        <div className="landing-explore-links">
          <button className="linky" onClick={onBrowseCommunity} disabled={isRestoring}>Community benchmarks</button>
          <button className="linky" onClick={onBrowseTournaments} disabled={isRestoring}>Tournament Predictions</button>
          <button className="linky" onClick={onBrowseHistory} disabled={isRestoring}>Melee History</button>
        </div>
      </section>
      <details className="privacy">
        <summary className="privacy-lead">How your data stays private</summary>
        {onCloudSignIn ? (
          <ul className="privacy-points">
            <li>Signing in syncs <b>only parsed stats</b> — never replay files — to your own private account.</li>
            <li>
              <b>Community contribution is a separate opt-in, off by default.</b> Turn it on any time from the{" "}
              Community tab or My Account to add anonymised stats from both players in your games to the shared benchmarks.
            </li>
            <li>Your email is used only for sign-in — never sold, published, shared, or used for marketing or outreach.</li>
          </ul>
        ) : (
          // Deliberately not "no tracking": this branch renders whenever cloud
          // sync is unconfigured, but the analytics mount in main.tsx is
          // unconditional, so a Vercel deploy without Supabase would have been
          // asserting something untrue. Gating copy on the wrong feature is how
          // that happened.
          <p className="privacy-points">No uploads and no accounts. Aggregate, cookieless visit counting is the only thing recorded, and it never touches replay data.</p>
        )}
      </details>
      <p className="landing-made-with">
        <b>Built with AI assistance.</b> AI coding tools were used throughout — and countless hours of hands-on
        refinement, testing, and design went in on top of them.
      </p>
      {!online && <div className="badge gold" role="status">Offline. Demo and saved stats are available. Public data may need an initial online visit.</div>}
    </div>
  );
}
