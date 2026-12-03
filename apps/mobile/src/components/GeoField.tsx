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
import { colors, tierColors } from "./theme";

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
      Alert.alert("Location permission needed", "Allow location access in Settings to record GPS positions.");
      return;
    }
    if (!(await Location.hasServicesEnabledAsync())) {
      Alert.alert("Location is off", "Turn on location (GPS) on this phone, then try again.");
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
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0, mayShowUserSettingsDialog: true },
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
    if (err) return Alert.alert("Not finished", err);
    stopWatching();
    setRecording(false);
    onChange(recorder.current.value());
  };

  const addHere = () => {
    if (!live) return;
    const v = recorder.current.add(live);
    setVerdict(v);
    if (!v.ok) Alert.alert("Can't use this reading", reasonText(v, live, settings.maxAccuracyM));
    rerender((n) => n + 1);
  };

  const clear = () =>
    Alert.alert("Clear location?", undefined, [
      { text: "Keep", style: "cancel" },
      { text: "Clear", style: "destructive", onPress: () => onChange(undefined) },
    ]);

  /* ---------- rendering ---------- */

  const status = verdict && !verdict.ok && verdict.reason !== "too-close" ? reasonText(verdict, live, settings.maxAccuracyM) : null;

  if (kind === "geopoint") {
    const p = saved[0];
    return (
      <View style={styles.card}>
        {header}
        {recording ? (
          <>
            <Text style={styles.big}>{accText(live)}</Text>
            <Text style={styles.muted}>
              Saves automatically at ±{settings.autoAcceptAccuracyM} m or better{best ? ` · best so far ${accText(best)}` : ""}
            </Text>
            {status ? <Text style={styles.warn}>{status}</Text> : null}
            <View style={styles.row}>
              <Btn label={best ? `Use this (${accText(best)})` : "Use this"} primary disabled={!best} onPress={() => best && finishPoint(best)} />
              <Btn label="Cancel" onPress={cancel} />
            </View>
          </>
        ) : p ? (
          <>
            <Text style={styles.value}>
              {p.lat.toFixed(6)}, {p.lon.toFixed(6)}
            </Text>
            <Text style={styles.muted}>
              ±{Math.round(p.acc ?? 0)} m{p.alt ? ` · altitude ${Math.round(p.alt)} m` : ""}
            </Text>
            <View style={styles.row}>
              <Btn label="Record again" onPress={start} />
              <Btn label="Clear" onPress={clear} />
            </View>
          </>
        ) : (
          <Btn label="Record location" primary onPress={start} />
        )}
      </View>
    );
  }

  const vs = recording ? recorder.current.vertices : openVertices(kind, saved);
  const measure =
    kind === "geoshape"
      ? vs.length >= 3
        ? `${formatArea(areaSqM([...vs]))} · perimeter ${formatDistance(lengthM(kind, [...vs]))}`
        : ""
      : vs.length >= 2
        ? formatDistance(lengthM(kind, [...vs]))
        : "";
  const noun = kind === "geoshape" ? "area" : "line";

  return (
    <View style={styles.card}>
      {header}
      {vs.length ? <ShapeSketch kind={kind} vertices={vs} here={recording ? live : undefined} /> : null}
      {vs.length ? (
        <Text style={styles.value}>
          {vs.length} point{vs.length === 1 ? "" : "s"}
          {measure ? ` · ${measure}` : ""}
        </Text>
      ) : null}

      {recording ? (
        <>
          <View style={styles.row}>
            {(["walk", "tap"] as const).map((m) => (
              <Pressable key={m} onPress={() => setMode(m)} style={[styles.seg, mode === m && styles.segOn]}>
                <Text style={[styles.segText, mode === m && { color: colors.primaryText }]}>{m === "walk" ? "Walk the edge" : "Tap at each corner"}</Text>
              </Pressable>
            ))}
          </View>
          <Text style={styles.muted}>
            GPS {accText(live)} ·{" "}
            {mode === "walk" ? `adds a point every ${settings.minDistanceM} m you walk` : "stand on a corner, then tap Add point"}
          </Text>
          {status ? <Text style={styles.warn}>{status}</Text> : null}
          <View style={styles.row}>
            {mode === "tap" ? <Btn label="Add point here" primary disabled={!live} onPress={addHere} /> : null}
            <Btn label="Undo" disabled={!vs.length} onPress={() => (recorder.current.undo(), rerender((n) => n + 1))} />
          </View>
          <View style={styles.row}>
            <Btn label={`Save ${noun}`} primary onPress={done} />
            <Btn label="Cancel" onPress={cancel} />
          </View>
        </>
      ) : vs.length ? (
        <View style={styles.row}>
          <Btn label="Continue editing" onPress={start} />
          <Btn label="Clear" onPress={clear} />
        </View>
      ) : (
        <Btn label={kind === "geoshape" ? "Record area" : "Record line"} primary onPress={start} />
      )}
    </View>
  );
}

function reasonText(v: FixVerdict, fix: GeoFix | undefined, maxAcc: number): string {
  if (v.ok) return "";
  if (v.reason === "mock") return "A fake-GPS app is active. Its locations are ignored.";
  if (v.reason === "accuracy") return `Waiting for better GPS (${accText(fix)}, need ±${maxAcc} m). Move into the open, away from buildings and trees.`;
  return "";
}

function Btn({ label, onPress, primary, disabled }: { label: string; onPress: () => void; primary?: boolean; disabled?: boolean }) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={[styles.btn, primary ? styles.btnPrimary : styles.btnSecondary, disabled && { opacity: 0.45 }]}
      accessibilityRole="button"
    >
      <Text style={[styles.btnText, primary && { color: colors.primaryText }]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: colors.border, gap: 6 },
  row: { flexDirection: "row", gap: 8, marginTop: 6, flexWrap: "wrap" },
  big: { fontSize: 28, fontWeight: "700", color: colors.text },
  value: { fontSize: 16, fontWeight: "600", color: colors.text },
  muted: { color: colors.muted },
  warn: { color: tierColors.amber.fg, backgroundColor: tierColors.amber.bg, padding: 8, borderRadius: 8 },
  btn: { flexGrow: 1, borderRadius: 10, paddingVertical: 12, paddingHorizontal: 14, alignItems: "center", minHeight: 44, justifyContent: "center" },
  btnPrimary: { backgroundColor: colors.primary },
  btnSecondary: { borderWidth: 1, borderColor: colors.primary },
  btnText: { color: colors.primary, fontWeight: "700", fontSize: 15 },
  seg: { flexGrow: 1, borderRadius: 999, borderWidth: 1, borderColor: colors.primary, paddingVertical: 8, alignItems: "center" },
  segOn: { backgroundColor: colors.primary },
  segText: { color: colors.primary, fontWeight: "600" },
});
