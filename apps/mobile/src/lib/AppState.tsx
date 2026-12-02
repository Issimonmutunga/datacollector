import { AutocompleteEngine, HistoryStore, scanAccess, type FormSchema, type ScanAccess } from "@fastmapper/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { getToken, refreshToken } from "./api";
import { listForms, loadHistory, persistHistory, saveForm } from "./db";
import { demoForm } from "./demoForm";
import type { ScanOutcome } from "./scanPipeline";

interface AppStateValue {
  ready: boolean;
  forms: FormSchema[];
  formById: (id: string) => FormSchema | undefined;
  addForm: (f: FormSchema) => Promise<void>;
  engine: AutocompleteEngine;
  history: HistoryStore;
  saveHistory: () => Promise<void>;
  access: ScanAccess;
  refreshAccess: () => Promise<void>;
  /** Scan results waiting to be applied by the form screen. */
  pendingScan: Record<string, ScanOutcome | undefined>;
  setPendingScan: (formId: string, s: ScanOutcome | undefined) => void;
}

const Ctx = createContext<AppStateValue | null>(null);

export function AppStateProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [forms, setForms] = useState<FormSchema[]>([]);
  const historyRef = useRef(new HistoryStore());
  const [engine, setEngine] = useState(() => new AutocompleteEngine(historyRef.current));
  const [access, setAccess] = useState<ScanAccess>({ allowed: false, reason: "no-token" });
  const [pendingScan, setPending] = useState<Record<string, ScanOutcome | undefined>>({});

  const refreshAccess = useCallback(async () => {
    setAccess(scanAccess(await getToken()));
  }, []);

  useEffect(() => {
    (async () => {
      const history = await loadHistory();
      historyRef.current = history;
      const e = new AutocompleteEngine(history);
      let stored = await listForms();
      if (!stored.length) {
        await saveForm(demoForm());
        stored = await listForms();
      }
      stored.forEach((f) => e.prepare(f));
      setEngine(e);
      setForms(stored);
      await refreshAccess();
      setReady(true);
      await refreshToken(); // network, best effort
      await refreshAccess();
    })();
  }, [refreshAccess]);

  const value = useMemo<AppStateValue>(
    () => ({
      ready,
      forms,
      formById: (id) => forms.find((f) => f.id === id),
      addForm: async (f) => {
        await saveForm(f);
        engine.prepare(f);
        setForms((prev) => [f, ...prev.filter((p) => p.id !== f.id)]);
      },
      engine,
      history: historyRef.current,
      saveHistory: () => persistHistory(historyRef.current),
      access,
      refreshAccess,
      pendingScan,
      setPendingScan: (formId, s) => setPending((p) => ({ ...p, [formId]: s })),
    }),
    [ready, forms, engine, access, refreshAccess, pendingScan],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAppState(): AppStateValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAppState outside AppStateProvider");
  return v;
}
