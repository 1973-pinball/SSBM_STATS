import { useCallback, useEffect, useState } from "react";

export const VIEW_GROUPS = [
  { label: "My Stats", views: [
    { id: "overview", label: "Overview" },
    { id: "matchups", label: "Matchups" },
    { id: "stages", label: "Stages" },
    { id: "opponents", label: "Opponents" },
  ] },
  { label: "Improve", views: [
    { id: "execution", label: "Execution" },
    { id: "insights", label: "Insights" },
  ] },
  { label: "Explore", views: [
    { id: "community", label: "Community" },
    { id: "tournaments", label: "Predictions" },
    { id: "liquipedia", label: "Melee History" },
  ] },
] as const;

type ViewGroup = typeof VIEW_GROUPS[number];
type ViewItem = ViewGroup["views"][number];
export type View = ViewItem["id"];
type Overlay = "guide" | "accounts" | "privacy";
interface Route { view: View; overlay: Overlay | null }

const views: readonly ViewItem[] = VIEW_GROUPS.flatMap(group => [...group.views]);
export const viewGroup = (view: View) => VIEW_GROUPS.find(group => group.views.some(item => item.id === view))!;
export const isExploreView = (view: View) => viewGroup(view).label === "Explore";

function readRoute(): Route {
  const params = new URLSearchParams(window.location.search);
  const view = params.get("view");
  const overlay = params.get("overlay");
  return {
    view: views.find(item => item.id === view)?.id ?? "overview",
    overlay: overlay === "guide" || overlay === "accounts" || overlay === "privacy" ? overlay : null,
  };
}

export function viewHref(view: View, overlay: Overlay | null = null) {
  const url = new URL(window.location.href);
  url.searchParams.set("view", view);
  if (overlay) url.searchParams.set("overlay", overlay);
  else url.searchParams.delete("overlay");
  return `${url.pathname}${url.search}${url.hash}`;
}

export function useAppNavigation() {
  const [route, setRoute] = useState(readRoute);

  useEffect(() => {
    const initial = readRoute();
    window.history.replaceState(window.history.state, "", viewHref(initial.view, initial.overlay));
    const onPop = () => setRoute(readRoute());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  const selectView = useCallback((view: View, replace = false) => {
    const current = readRoute();
    if (current.view === view && current.overlay === null) return;
    window.history[replace || current.overlay ? "replaceState" : "pushState"](null, "", viewHref(view));
    setRoute({ view, overlay: null });
  }, []);

  const openOverlay = useCallback((overlay: Overlay) => {
    const current = readRoute();
    if (current.overlay === overlay) return;
    const canGoBack = !current.overlay || window.history.state?.ssbmOverlay === true;
    window.history[current.overlay ? "replaceState" : "pushState"]({ ssbmOverlay: canGoBack }, "", viewHref(current.view, overlay));
    setRoute({ view: current.view, overlay });
  }, []);

  const closeOverlay = useCallback(() => {
    const current = readRoute();
    if (!current.overlay) return;
    if (window.history.state?.ssbmOverlay === true) {
      window.history.back();
      return;
    }
    window.history.replaceState(null, "", viewHref(current.view));
    setRoute({ view: current.view, overlay: null });
  }, []);

  return { ...route, selectView, openOverlay, closeOverlay };
}
