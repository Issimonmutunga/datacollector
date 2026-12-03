import {
  areaSqM,
  betterFix,
  captureSettings,
  formatArea,
  formatDistance,
  formatOdkGeo,
  GeoRecorder,
  lengthM,
  openVertices,
  parseOdkGeo,
  type FixVerdict,
  type FormField,
  type GeoFix,
  type GeoKind,
} from "@fastmapper/core";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import * as Location from "expo-location";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { ShapeSketch } from "./ShapeSketch";
import { base, useStyles, useTheme, type Palette } from "./theme";

interface Props {
  field: FormField & { type: GeoKind };
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  header: ReactNode;
}

type Mode = "walk" | "tap";

const KEEP_AWAKE_TAG = "fastmapper-geo";

function toFix(loc: Location.LocationObject): GeoFix {
  return {
    lat: loc.coords.latitude,
    lon: loc.coords.longitude,
    alt: loc.coords.altitude ?? 0,
    acc: loc.coords.accuracy ?? Number.POSITIVE_INFINITY,
    time: loc.timestamp,
    mocked: loc.mocked,
  };
}

const accText = (f?: GeoFix) => (f && Number.isFinite(f.acc) ? `±${Math.round(f.acc!)} m` : "searching…");

/**
 * geopoint / geotrace / geoshape capture from the phone's GPS.
 *  - Point: keeps the best reading and auto-accepts once it's within the
 *    form's `capture-accuracy` (default 5 m); "Use this" accepts earlier.
 *  - Line / area: "Walk" records a vertex every `min-distance` metres
 *    (default 5) as the collector walks the boundary; "Tap" adds a vertex
 *    only when the collector taps, standing on each corner.
 * Readings worse than `warning-accuracy` (default 20 m) and fake-GPS
 * readings are ignored. The screen stays on while recording.
 */
export function GeoField({ field, value, onChange, header }: Props) {
  const kind = field.type;
  const { c } = useTheme();
  const b = useStyles(base);
  const s = useStyles(makeStyles);
  const settings = useMemo(() => captureSettings(field.parameters), [field.parameters]);
  const saved = useMemo(() => parseOdkGeo(value), [value]);

  const [recording, setRecording] = useState(false);
  const [mode, setMode] = useState<Mode>(kind === "geoshape" ? "tap" : "walk");
  const [live, setLive] = useState<GeoFix>();
  const [best, setBest] = useState<GeoFix>();
  const [verdict, setVerdict] = useState<FixVerdict>();
  const [, rerender] = useState(0);

  const recorder = useRef(new GeoRecorder(kind, settings));
  const sub = useRef<Location.LocationSubscription | null>(null);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const bestRef = useRef<GeoFix | undefined>(undefined);

  const stopWatching = () => {
    sub.current?.remove();
    sub.current = null;
    void deactivateKeepAwake(KEEP_AWAKE_TAG);
  };
  useEffect(() => stopWatching, []);

  const finishPoint = (fix: GeoFix) => {
    stopWatching();
    setRecording(false);
    onChange(formatOdkGeo("geopoint", [fix]));
  };

  const onLocation = (loc: Location.LocationObject) => {
    const fix = toFix(loc);
    setLive(fix);
    const rec = recorder.current;
    if (kind === "geopoint") {
      const v = rec.check(fix);
      setVerdict(v);
      if (!v.ok) return;
      const b = betterFix(bestRef.current, fix);
      bestRef.current = b;
      setBest(b);
      if ((b.acc ?? Infinity) <= settings.autoAcceptAccuracyM) finishPoint(b);
      return;
    }
    if (modeRef.current === "walk") {
      setVerdict(rec.offer(fix));
      rerender((n) => n + 1);
    } else {
      setVerdict(rec.check(fix));
    }
  };

  const start = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (!perm.granted) {
      Alert.alert("Allow location access in Settings.");
      return;
    }
    if (!(await Location.hasServicesEnabledAsync())) {
      Alert.alert("Turn on location.");
      return;
    }
    recorder.current = new GeoRecorder(kind, settings, kind === "geopoint" ? [] : saved);
    bestRef.current = undefined;
    setBest(undefined);
    setLive(undefined);
    setVerdict(undefined);
    setRecording(true);
    void activateKeepAwakeAsync(KEEP_AWAKE_TAG);
    try {
      sub.current = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0, mayShowUserSettingsDialog: false },
        onLocation,
        (reason) => Alert.alert("GPS error", reason),
      );
    } catch (e) {
      stopWatching();
      setRecording(false);
      Alert.alert("GPS error", String((e as Error).message));
    }
  };

  const cancel = () => {
    stopWatching();
    setRecording(false);
  };

  const done = () => {
    const err = recorder.current.error();
    if (err) return Alert.alert(err);
    stopWatching();
    setRecording(false);
    onChange(recorder.current.value());
  };

  const addHere = () => {
    if (!live) return;
    const v = recorder.current.add(live);
    setVerdict(v);
    if (!v.ok) Alert.alert(reasonText(v, live, settings.maxAccuracyM));
    rerender((n) => n + 1);
  };

  const clear = () =>
    Alert.alert("Clear?", undefined, [
      { text: "Keep", style: "cancel" },
      { text: "Clear", style: "destructive", onPress: () => onChange(undefined) },
    ]);

  /* ---------- rendering ---------- */

  const warning = verdict && !verdict.ok && verdict.reason !== "too-close" ? reasonText(verdict, live, settings.maxAccuracyM) : null;
  const Warn = () => (warning ? <Text style={[s.warn, { color: c.tier.amber.fg }]}>{warning}</Text> : null);

  if (kind === "geopoint") {
    const p = saved[0];
    return (
      <View>
        {header}
        {recording ? (
          <>
            <Text style={s.big}>{accText(best ?? live)}</Text>
            <Warn />
            <View style={s.row}>
              <Btn label="Use" primary disabled={!best} onPress={() => best && finishPoint(best)} />
              <Btn label="Cancel" onPress={cancel} />
            </View>
          </>
        ) : p ? (
          <View style={s.row}>
            <Text style={[s.value, { flex: 1 }]}>
              {p.lat.toFixed(6)}, {p.lon.toFixed(6)} <Text style={b.muted}>±{Math.round(p.acc ?? 0)} m</Text>
            </Text>
            <Link label="Redo" onPress={start} />
            <Link label="Clear" onPress={clear} />
          </View>
        ) : (
          <Btn label="Record" onPress={start} />
        )}
      </View>
    );
  }

  const vs = recording ? recorder.current.vertices : openVertices(kind, saved);
  const measure =
    kind === "geoshape"
      ? vs.length >= 3
        ? formatArea(areaSqM([...vs])).replace(/ \(.*\)$/, "")
        : ""
      : vs.length >= 2
        ? formatDistance(lengthM(kind, [...vs]))
        : "";

  return (
    <View>
      {header}
      {vs.length ? <ShapeSketch kind={kind} vertices={vs} here={recording ? live : undefined} /> : null}
      {vs.length ? (
        <View style={s.row}>
          <Text style={[s.value, { flex: 1 }]}>
            {measure || `${vs.length} pt`} <Text style={b.muted}>{measure ? `· ${vs.length} pts` : ""}</Text>
          </Text>
          {!recording ? (
            <>
              <Link label="Edit" onPress={start} />
              <Link label="Clear" onPress={clear} />
            </>
          ) : null}
        </View>
      ) : null}

      {recording ? (
        <>
          <View style={s.row}>
            {(["walk", "tap"] as const).map((m) => (
              <Pressable key={m} onPress={() => setMode(m)} style={[b.chip, mode === m && b.chipOn]}>
                <Text style={[b.chipText, mode === m && b.chipTextOn]}>{m === "walk" ? "Walk" : "Tap"}</Text>
              </Pressable>
            ))}
            <Text style={[b.muted, s.acc]}>{accText(live)}</Text>
          </View>
          <Warn />
          <View style={s.row}>
            {mode === "tap" ? <Btn label="Add point" primary disabled={!live} onPress={addHere} /> : null}
            <Btn label="Undo" disabled={!vs.length} onPress={() => (recorder.current.undo(), rerender((n) => n + 1))} />
          </View>
          <View style={s.row}>
            <Btn label="Save" primary={mode === "walk"} onPress={done} />
            <Btn label="Cancel" onPress={cancel} />
          </View>
        </>
      ) : vs.length ? null : (
        <Btn label="Record" onPress={start} />
      )}
    </View>
  );
}

function reasonText(v: FixVerdict, fix: GeoFix | undefined, maxAcc: number): string {
  if (v.ok) return "";
  if (v.reason === "mock") return "Fake GPS ignored";
  if (v.reason === "accuracy") return `Weak GPS ${accText(fix)} (need ±${maxAcc} m)`;
  return "";
}

function Btn({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  const b = useStyles(base);
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[primary ? b.primary : b.secondary, { flexGrow: 1 }, disabled && b.disabled]} accessibilityRole="button">
      <Text style={primary ? b.primaryText : b.secondaryText}>{label}</Text>
    </Pressable>
  );
}

function Link({ label, onPress }: { label: string; onPress: () => void }) {
  const b = useStyles(base);
  return (
    <Pressable onPress={onPress} hitSlop={10} accessibilityRole="button">
      <Text style={b.link}>{label}</Text>
    </Pressable>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    row: { flexDirection: "row", gap: 10, marginTop: 8, alignItems: "center", flexWrap: "wrap" },
    big: { fontSize: 34, fontWeight: "300", color: c.text, marginVertical: 4 },
    value: { fontSize: 16, color: c.text },
    acc: { marginLeft: "auto" },
    warn: { marginTop: 6, fontSize: 14 },
  });
