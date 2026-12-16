import { useCallback, useEffect, useState } from "react";

export function useAppEnvironment(busy: boolean) {
  const [online, setOnline] = useState(() => navigator.onLine);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [updateApplied, setUpdateApplied] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    const onInstall = (event: BeforeInstallPromptEvent) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const onUpdateApplied = () => setUpdateApplied(true);
    const onOfflineReady = () => setOfflineReady(true);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onInstall);
    window.addEventListener("ssbm:update-applied", onUpdateApplied);
    window.addEventListener("ssbm:offline-ready", onOfflineReady);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onInstall);
      window.removeEventListener("ssbm:update-applied", onUpdateApplied);
      window.removeEventListener("ssbm:offline-ready", onOfflineReady);
    };
  }, []);

  useEffect(() => {
    if (!offlineReady) return;
    const id = window.setTimeout(() => setOfflineReady(false), 6000);
    return () => window.clearTimeout(id);
  }, [offlineReady]);

  const installApp = useCallback(() => {
    if (!installPrompt) return;
    void installPrompt.prompt().then(() => installPrompt.userChoice).finally(() => setInstallPrompt(null));
  }, [installPrompt]);

  const reloadForUpdate = useCallback(() => {
    const last = Number(sessionStorage.getItem("ssbm-update-reload-at") ?? 0);
    if (Date.now() - last < 30_000) {
      setUpdateApplied(false);
      return;
    }
    sessionStorage.setItem("ssbm-update-reload-at", String(Date.now()));
    window.location.reload();
  }, []);
  useEffect(() => {
    if (!updateApplied || busy) return;
    reloadForUpdate();
  }, [busy, reloadForUpdate, updateApplied]);
  const showUpdateToast = updateApplied && busy;
  return { online, installApp: installPrompt ? installApp : null, showUpdateToast, offlineReady, dismissOfflineReady: () => setOfflineReady(false) };
}
