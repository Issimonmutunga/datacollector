import type { Tier } from "@fastmapper/core";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { StyleSheet, useColorScheme } from "react-native";
import { kvGet, kvSet } from "../lib/db";

/**
 * Neutral "chrome" palettes: white / greys in light mode, charcoal in dark.
 * The only accent is the text colour itself (black buttons in light mode,
 * white in dark), so answers stand out and nothing else competes for attention.
 * Colour is reserved for scan confidence (green / amber / red).
 */
export interface Palette {
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  accent: string;
  onAccent: string;
  danger: string;
  tier: Record<Tier, { fg: string; bg: string }>;
}

const light: Palette = {
  bg: "#FFFFFF",
  surface: "#F1F3F4",
  text: "#202124",
  muted: "#5F6368",
  border: "#DADCE0",
  accent: "#202124",
  onAccent: "#FFFFFF",
  danger: "#D93025",
  tier: {
    green: { fg: "#188038", bg: "#E6F4EA" },
    amber: { fg: "#B06000", bg: "#FEF7E0" },
    red: { fg: "#D93025", bg: "#FCE8E6" },
  },
};

const dark: Palette = {
  bg: "#202124",
  surface: "#303134",
  text: "#E8EAED",
  muted: "#9AA0A6",
  border: "#3C4043",
  accent: "#E8EAED",
  onAccent: "#202124",
  danger: "#F28B82",
  tier: {
    green: { fg: "#81C995", bg: "#1E3A28" },
    amber: { fg: "#FDD663", bg: "#3D3417" },
    red: { fg: "#F28B82", bg: "#41201E" },
  },
};

export const tierLabel: Record<Tier, string> = { green: "Filled", amber: "Check", red: "Unsure" };

export type ThemeMode = "system" | "light" | "dark";

interface ThemeValue {
  c: Palette;
  scheme: "light" | "dark";
  mode: ThemeMode;
  setMode: (m: ThemeMode) => void;
  /** One-tap switch between light and dark. */
  toggle: () => void;
}

const Ctx = createContext<ThemeValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme() === "dark" ? "dark" : "light";
  const [mode, setModeState] = useState<ThemeMode>("system");

  useEffect(() => {
    kvGet("theme").then((v) => {
      if (v === "light" || v === "dark" || v === "system") setModeState(v);
    });
  }, []);

  const setMode = useCallback((m: ThemeMode) => {
    setModeState(m);
    void kvSet("theme", m);
  }, []);

  const scheme = mode === "system" ? system : mode;
  const value = useMemo<ThemeValue>(
    () => ({ c: scheme === "dark" ? dark : light, scheme, mode, setMode, toggle: () => setMode(scheme === "dark" ? "light" : "dark") }),
    [scheme, mode, setMode],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useTheme(): ThemeValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("useTheme outside ThemeProvider");
  return v;
}

/** `const s = useStyles(makeStyles)` with `makeStyles = (c: Palette) => StyleSheet.create({...})`. */
export function useStyles<T>(make: (c: Palette) => T): T {
  const { c } = useTheme();
  return useMemo(() => make(c), [make, c]);
}

/** Shared building blocks so every screen looks the same. */
export const base = (c: Palette) =>
  StyleSheet.create({
    page: { padding: 16, paddingBottom: 48, gap: 4 },
    label: { fontSize: 15, fontWeight: "600", color: c.text },
    muted: { color: c.muted, fontSize: 14 },
    input: { backgroundColor: c.surface, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, color: c.text },
    primary: { backgroundColor: c.accent, borderRadius: 999, paddingVertical: 13, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", minHeight: 46 },
    primaryText: { color: c.onAccent, fontWeight: "600", fontSize: 16 },
    secondary: { backgroundColor: c.surface, borderRadius: 999, paddingVertical: 13, paddingHorizontal: 20, alignItems: "center", justifyContent: "center", minHeight: 46 },
    secondaryText: { color: c.text, fontWeight: "600", fontSize: 16 },
    link: { color: c.text, fontWeight: "600", fontSize: 15 },
    chip: { backgroundColor: c.surface, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 8, minHeight: 36, justifyContent: "center" },
    chipOn: { backgroundColor: c.accent },
    chipText: { color: c.text, fontSize: 15 },
    chipTextOn: { color: c.onAccent },
    divider: { height: StyleSheet.hairlineWidth, backgroundColor: c.border },
    disabled: { opacity: 0.4 },
  });
