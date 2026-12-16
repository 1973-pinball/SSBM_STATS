import { useEffect, useState } from "react";

export function isDatasetObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Deduplicate requests and allow retry after a connection or validation failure. */
export function publicDataset<T>(url: string, parse: (value: unknown) => T | null): () => Promise<T> {
  let pending: Promise<T> | null = null;
  return () => pending ??= fetch(url, { cache: "force-cache" }).then(async (response) => {
    if (!response.ok) throw new Error(`Snapshot request failed (${response.status})`);
    const data = parse(await response.json());
    if (data === null) throw new Error("Unsupported snapshot data");
    return data;
  }).catch((error: unknown) => {
    pending = null;
    throw error;
  });
}

type DatasetState<T> = { status: "loading" } | { status: "error" } | { status: "ready"; data: T };

export function usePublicDataset<T>(load: () => Promise<T>) {
  const [state, setState] = useState<DatasetState<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void load().then((data) => {
      if (active) setState({ status: "ready", data });
    }, () => {
      if (active) setState({ status: "error" });
    });
    return () => { active = false; };
  }, [load, attempt]);
  const retry = () => {
    setState({ status: "loading" });
    setAttempt((value) => value + 1);
  };
  return { state, retry };
}
