import { useCallback, useEffect, useState } from "react";

export type HintName = "points" | "prices" | "models";
type SeenHints = Partial<Record<HintName, boolean>>;

function readHints(key: string): SeenHints {
  try { return JSON.parse(localStorage.getItem(key) || "{}") ?? {}; }
  catch { return {}; }
}

export function useFirstUseHints(datasetId: string) {
  const key = `ideal-life:seen-hints:${datasetId}`;
  const [seen, setSeen] = useState(() => readHints(key));
  useEffect(() => {
    setSeen(readHints(key));
    const sync = (event: StorageEvent) => { if (event.key === key) setSeen(readHints(key)); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  const dismiss = useCallback((name: HintName) => {
    setSeen((current) => {
      if (current[name]) return current;
      const next = { ...readHints(key), ...current, [name]: true };
      try { localStorage.setItem(key, JSON.stringify(next)); } catch { /* Keep the hint dismissed for this visit. */ }
      return next;
    });
  }, [key]);
  return { seen, dismiss };
}
