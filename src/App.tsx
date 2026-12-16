import { Component, Suspense, lazy, useRef, type ReactNode } from "react";
import { DashboardNavigation, ViewLink } from "./components/DashboardNavigation";
import { AppHeader, DashboardHeader } from "./components/DashboardHeader";
import { Landing } from "./components/Landing";
import { ProgressBar, IdentityPicker } from "./components/ProgressAndIdentity";
import { FilterBar } from "./components/FilterBar";
import { CommunityConsent } from "./components/CommunityConsent";
import { ReplayImportNotice } from "./components/ReplayImportNotice";
import { useReplayLibrary } from "./lib/useReplayLibrary";
import { useAppEnvironment } from "./lib/useAppEnvironment";
import { isExploreView, useAppNavigation, viewGroup, type View } from "./lib/appNavigation";
import { DEFAULT_FILTERS, type Filters } from "./lib/types";
import { discoverFromFileList } from "./lib/pool";
import { cloudEnabled } from "./lib/supabase";

const Overview = lazy(() => import("./components/Overview").then(module => ({ default: module.Overview })));
const Matchups = lazy(() => import("./components/MatchupsView").then(module => ({ default: module.Matchups })));
const Stages = lazy(() => import("./components/StagesView").then(module => ({ default: module.Stages })));
const Opponents = lazy(() => import("./components/OpponentsView").then(module => ({ default: module.Opponents })));
const Execution = lazy(() => import("./components/ExecutionView").then(module => ({ default: module.Execution })));
const Insights = lazy(() => import("./components/Insights").then(module => ({ default: module.Insights })));
const Teams = lazy(() => import("./components/Teams").then(module => ({ default: module.Teams })));
const Community = lazy(() => import("./components/Community").then(module => ({ default: module.Community })));
const Liquipedia = lazy(() => import("./components/liquipedia/Liquipedia").then(module => ({ default: module.Liquipedia })));
const TournamentArchive = lazy(() => import("./components/TournamentArchive").then(module => ({ default: module.TournamentArchive })));
const MetricsGuide = lazy(() => import("./components/MetricsGuide").then(module => ({ default: module.MetricsGuide })));
const AccountsEditor = lazy(() => import("./components/AccountsEditor").then(module => ({ default: module.AccountsEditor })));
const PrivacyPromise = lazy(() => import("./components/PrivacyPromise").then(module => ({ default: module.PrivacyPromise })));

const NEEDS_FULL_STATS: ReadonlySet<View> = new Set(["execution", "insights"]);
const viewLoading = <div className="empty-note" role="status">Loading…</div>;

function ReloadNotice({ children }: { children: ReactNode }) {
  return <div className="error-note" role="alert">
    {children}
    <button className="ghost" type="button" onClick={() => window.location.reload()}>Reload</button>
  </div>;
}

class ViewErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return <ReloadNotice>
      {navigator.onLine ? "This view couldn’t load. Reload to try again, or open another view."
        : "This view couldn’t load offline. Your local dashboard is available from My Stats."}
    </ReloadNotice>;
  }
}

type Library = ReturnType<typeof useReplayLibrary>;

function ReplayInputs({ library }: { library: Library }) {
  return <>
    <input ref={library.topbarFolderPickRef} type="file" multiple accept=".slp,.slpz" hidden
      {...({ webkitdirectory: "" } as Record<string, string>)}
      onChange={event => {
        if (event.currentTarget.files) library.onPickFiles(event.currentTarget.files, true);
        event.currentTarget.value = "";
      }} />
    <input ref={library.topbarFilesPickRef} type="file" multiple accept=".slp,.slpz" hidden
      onChange={event => {
        if (event.currentTarget.files?.length) library.onPickFiles(event.currentTarget.files);
        event.currentTarget.value = "";
      }} />
    <input ref={library.analysisFilesPickRef} type="file" multiple accept=".slp,.slpz" hidden
      onChange={event => {
        if (event.currentTarget.files?.length) {
          void library.syncPickedFiles(discoverFromFileList(event.currentTarget.files), true);
        }
        event.currentTarget.value = "";
      }} />
  </>;
}

function DashboardView({ view, library, selectView, onAccounts }: {
  view: View;
  library: Library;
  selectView: (view: View) => void;
  onAccounts: () => void;
}) {
  const { accounts, filters, filtered, setFilters } = library;
  const updateFilters = (patch: Partial<Filters>) => setFilters(current => ({ ...current, ...patch }));
  const filterOverview = (patch: Partial<Filters>) => {
    updateFilters(patch);
    selectView("overview");
  };

  // Header previews have outcomes but no frame measurements. Wait before
  // displaying execution averages or trends computed from the partial sample.
  if (library.hasPreviews && NEEDS_FULL_STATS.has(view)) {
    return <div className="empty-note" role="status">
      Waiting for execution stats from the replay scan. This view opens when parsing finishes.
    </div>;
  }

  switch (view) {
    case "overview":
      return library.showTeams
        ? <Teams games={library.filteredTeams} onSelectTeammate={teammateCode => updateFilters({ teammateCode })} />
        : <Overview games={filtered} allGames={library.resolved} teamGames={library.filteredTeams} filters={filters} accounts={accounts}
          onSelectMyCharacter={myCharacter => updateFilters({ myCharacter })}
          onSelectMode={gameTypes => updateFilters({ gameTypes })}
          onSelectAccount={accountCode => updateFilters({ accountCode })} />;
    case "matchups":
      return <Matchups games={filtered} onSelect={(myCharacter, oppCharacter) => filterOverview({ myCharacter, oppCharacter })} />;
    case "stages":
      return <Stages games={filtered} onSelect={(stageId, character, side) =>
        filterOverview({ stageId, ...(side === "opp" ? { oppCharacter: character } : { myCharacter: character }) })} />;
    case "opponents":
      return <Opponents games={filtered} accounts={accounts} onSelect={opponentCode => filterOverview({ opponentCode })} />;
    case "execution":
      return <Execution games={filtered} isDemo={library.isDemo}
        demoGames={library.isDemo ? library.resolved : undefined}
        selectedCharacterId={filters.myCharacter} selectedOpponentCharacterId={filters.oppCharacter}
        selectedStageId={filters.stageId} selectedOpponentCode={filters.opponentCode}
        onSelectOpponentCharacter={oppCharacter => updateFilters({ oppCharacter })}
        onAnalyzeInteractions={library.onAnalyzeInteractions}
        onSelectAnalysisFiles={() => library.analysisFilesPickRef.current?.click()}
        analyzingInteractions={library.busy || library.pickingFolder} />;
    case "insights":
      return <Insights games={filtered} />;
    case "community":
      return <Community games={library.resolved} isDemo={library.isDemo} onOpenAccount={onAccounts} />;
    case "tournaments":
      return <TournamentArchive />;
    case "liquipedia":
      return <Liquipedia />;
  }
}

export default function App() {
  const { view: requestedView, overlay, openOverlay, closeOverlay, selectView } = useAppNavigation();
  const library = useReplayLibrary(overlay === "accounts");
  const env = useAppEnvironment(library.busy);
  const { phase, filters, accounts, importReport } = library;
  const dashboard = phase === "dashboard";
  const explore = isExploreView(requestedView);
  const view = library.showTeams && !explore ? "overview" : requestedView;
  const activeView = dashboard || explore;
  const content = useRef<HTMLElement>(null);
  const onAccounts = () => {
    if (dashboard) openOverlay("accounts");
    else if (cloudEnabled) library.onCloudSignIn();
  };

  const navigate = (next: View) => {
    if (library.showTeams && !isExploreView(next) && next !== "overview") {
      library.setFilters(({ range, rangeStart, rangeEnd }) => ({ ...DEFAULT_FILTERS, range, rangeStart, rangeEnd }));
    }
    if (next === requestedView) return;
    selectView(next);
    content.current?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  };

  const changeFilters = (next: Filters) => {
    library.setFilters(next);
    if (next.format === "teams" && filters.format !== "teams") selectView("overview");
  };
  const clearFilters = () => changeFilters({ ...DEFAULT_FILTERS, format: filters.format, includeCpuGames: filters.includeCpuGames });

  return (
    <div className="shell">
      {dashboard ? (
        <DashboardHeader library={library} online={env.online} installApp={env.installApp}
          onAccounts={onAccounts} onGuide={() => openOverlay("guide")} onReset={() => {
            library.reset();
            selectView("overview", true);
          }} />
      ) : phase !== "landing" || explore ? (
        <AppHeader>{explore && <div className="setup-link"><ViewLink view="overview" onNavigate={navigate}>Replay setup</ViewLink></div>}</AppHeader>
      ) : null}

      {dashboard && !explore && <CommunityConsent isDemo={library.isDemo} variant="bar" onOpenCommunity={() => navigate("community")} />}
      {library.pipelineError && <ReloadNotice>{library.pipelineError}</ReloadNotice>}

      {activeView && <DashboardNavigation view={view} standalone={!dashboard} teams={library.showTeams} onNavigate={navigate} />}
      {dashboard && <ReplayInputs library={library} />}
      {dashboard && !explore && (
        <FilterBar filters={filters} setFilters={changeFilters} games={library.resolved} teamGames={library.resolvedTeams}
          hasTeamGames={library.hasTeamGames} accounts={accounts} cpuGameCount={library.cpuGameCount} />
      )}

      <main ref={content} tabIndex={-1} aria-label={activeView
        ? library.showTeams && view === "overview" ? "Teams" : viewGroup(view).views.find(item => item.id === view)?.label
        : undefined}>
        {dashboard && importReport && !explore && (
          <ReplayImportNotice report={importReport} onDismiss={library.dismissImportReport}
            onAccounts={() => { library.dismissImportReport(); onAccounts(); }}
            onClearFilters={() => { library.dismissImportReport(); clearFilters(); }}
            onIncludeCpu={() => { library.dismissImportReport(); library.setFilters(current => ({ ...current, includeCpuGames: true })); }}
            onSwitchFormat={() => {
              library.dismissImportReport();
              changeFilters({ ...DEFAULT_FILTERS, format: importReport.format === "singles" ? "teams" : "singles", includeCpuGames: filters.includeCpuGames });
            }} />
        )}
        {dashboard && !explore && !library.isDemo && library.folderIssues.length > 0 && (
          <div className="empty-note" role="status">
            Couldn’t scan {library.folderIssues.join(", ")}. Open Library to reconnect or add those folders again.
            Your saved stats and accessible folders are still available.
          </div>
        )}
        {activeView ? (
          <ViewErrorBoundary key={library.showTeams && view === "overview" ? "teams" : view}>
            <Suspense fallback={viewLoading}>
              <DashboardView view={view} library={library} selectView={navigate} onAccounts={onAccounts} />
            </Suspense>
          </ViewErrorBoundary>
        ) : phase === "landing" ? (
          <Landing onPickDirectory={library.onPickDirectory} onPickFiles={library.onPickFiles} onDemo={library.onDemo}
            onBrowseHistory={() => navigate("liquipedia")} onBrowseCommunity={() => navigate("community")}
            onBrowseTournaments={() => navigate("tournaments")} supportsFsAccess={library.supportsFsAccess}
            onCloudSignIn={cloudEnabled ? library.onCloudSignIn : null} cloudRestoring={library.cloudRestoring}
            online={env.online} onInstall={env.installApp} />
        ) : phase === "parsing" ? (
          library.progress && <ProgressBar p={library.progress} />
        ) : (
          <IdentityPicker gameCounts={library.gameCounts} parsing={library.syncing} onConfirm={library.confirmIdentity} />
        )}
      </main>

      {overlay && (
        <ViewErrorBoundary key={overlay}>
          <Suspense fallback={null}>
            {overlay === "guide" && <MetricsGuide onClose={closeOverlay} />}
            {overlay === "accounts" && <AccountsEditor accounts={accounts} gameCounts={library.gameCounts} isDemo={library.isDemo}
              onSave={next => { library.saveAccounts(next); closeOverlay(); }} onClose={closeOverlay} />}
            {overlay === "privacy" && <PrivacyPromise onClose={closeOverlay} />}
          </Suspense>
        </ViewErrorBoundary>
      )}

      <footer className="site-footer" data-build={__BUILD_ID__}>
        <span>Brought to you by Studio Pinball · © 2026</span>
        <a href="https://ssbmstats.com/">ssbmstats.com</a>
        <a href="/about">About</a>
        <a href="/metrics">Metrics</a>
        <a href="/melee-majors">Melee majors</a>
        <a href="https://github.com/1973-pinball/SSBM_STATS">GitHub Repo</a>
        <a href="mailto:info.studio.pinball@gmail.com">info.studio.pinball@gmail.com</a>
        <button className="footer-link" type="button" onClick={() => openOverlay("privacy")}>Privacy promise</button>
      </footer>

      {env.showUpdateToast && <div className="pwa-toast" role="status">
        <span><b>Update ready.</b> It will reload when local parsing finishes.</span>
      </div>}
      {!env.showUpdateToast && env.offlineReady && <div className="pwa-toast" role="status">
        <span><b>Ready offline.</b> Your local stats are available on this device.</span>
        <button className="ghost" type="button" aria-label="Dismiss" onClick={env.dismissOfflineReady}>×</button>
      </div>}
    </div>
  );
}
