import { labelOf, type FieldExtraction } from "@fastmapper/core";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { base, tierLabel, useStyles, useTheme, type Palette } from "../src/components/theme";
import { useAppState } from "../src/lib/AppState";
import { cropEvidence } from "../src/lib/ocr";
import { runScan, type ScanOutcome } from "../src/lib/scanPipeline";

const CLOUD_NOTE: Partial<Record<ScanOutcome["cloud"], string>> = {
  offline: "Offline",
  failed: "Cloud check unavailable",
  quota: "Cloud allowance used up",
};

export default function ScanScreen() {
  const { formId, lang } = useLocalSearchParams<{ formId: string; lang?: string }>();
  const router = useRouter();
  const { formById, setPendingScan, access } = useAppState();
  const form = formById(formId);
  const cam = useRef<CameraView>(null);
  const [perm, requestPerm] = useCameraPermissions();
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<ScanOutcome | null>(null);
  const [crops, setCrops] = useState<Record<string, string>>({});
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const { c } = useTheme();
  const b = useStyles(base);
  const s = useStyles(makeStyles);

  // Paywall guard (the button is also gated, this protects deep links).
  useEffect(() => {
    if (!access.allowed) router.replace("/account");
  }, [access.allowed, router]);

  useEffect(() => {
    if (!outcome) return;
    (async () => {
      const out: Record<string, string> = {};
      for (const e of outcome.extractions) {
        if (e.evidence.box && e.tier !== "green") {
          try {
            out[e.field] = await cropEvidence(outcome.image.uri, e.evidence.box, outcome.image.width, outcome.image.height);
          } catch {
            /* evidence is best-effort */
          }
        }
      }
      setCrops(out);
    })();
  }, [outcome]);

  if (!form) return <Text style={{ padding: 16 }}>Form not found.</Text>;
  if (!perm) return <ActivityIndicator style={{ marginTop: 48 }} color={c.text} />;
  if (!perm.granted) {
    return (
      <View style={s.center}>
        <Pressable style={b.primary} onPress={requestPerm}>
          <Text style={b.primaryText}>Allow camera</Text>
        </Pressable>
      </View>
    );
  }

  const capture = async () => {
    setBusy(true);
    setError(null);
    try {
      const photo = await cam.current?.takePictureAsync({ quality: 0.9 });
      if (!photo) throw new Error("No photo captured");
      setOutcome(await runScan(form, photo.uri, {}, lang));
    } catch (e) {
      setError(String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  if (!outcome) {
    return (
      <View style={{ flex: 1, backgroundColor: "#000" }}>
        <CameraView ref={cam} style={{ flex: 1 }} facing="back" />
        <View style={s.shutterBar}>
          {error ? <Text style={s.hint}>{error}</Text> : null}
          <Pressable style={s.shutter} onPress={capture} disabled={busy} accessibilityLabel="Take photo">
            {busy ? <ActivityIndicator color="#202124" /> : null}
          </Pressable>
        </View>
      </View>
    );
  }

  const fieldLabel = (e: FieldExtraction) => {
    const f = form.fields.find((x) => x.name === e.field);
    return f ? labelOf(f.label, lang ?? form.defaultLanguage, f.name) : e.field;
  };
  // Red = probable misread: shown for context but not applied by default.
  const accepted = outcome.extractions.filter((e) => e.tier !== "red" && !rejected.has(e.field));
  const toCheck = outcome.extractions.filter((e) => e.tier === "amber").length;
  const note = CLOUD_NOTE[outcome.cloud];

  return (
    <ScrollView contentContainerStyle={b.page}>
      <Text style={[b.muted, s.summary]}>
        {outcome.extractions.length} found{toCheck ? ` · ${toCheck} to check` : ""}
        {note ? ` · ${note}` : ""}
      </Text>
      {outcome.extractions.map((e) => {
        const t = c.tier[e.tier];
        const off = rejected.has(e.field) || e.tier === "red";
        return (
          <View key={e.field} style={[s.item, { opacity: off ? 0.45 : 1 }]}>
            <View style={s.row}>
              <Text style={b.muted}>{fieldLabel(e)}</Text>
              <Text style={[s.tier, { color: t.fg }]}>{tierLabel[e.tier]}</Text>
            </View>
            <Text style={s.value}>{e.display}</Text>
            {crops[e.field] ? <Image source={{ uri: crops[e.field] }} style={s.crop} resizeMode="contain" /> : null}
            {e.tier !== "red" ? (
              <Pressable
                onPress={() =>
                  setRejected((prev) => {
                    const n = new Set(prev);
                    if (n.has(e.field)) n.delete(e.field);
                    else n.add(e.field);
                    return n;
                  })
                }
              >
                <Text style={[b.muted, s.toggle]}>{rejected.has(e.field) ? "Use" : "Skip"}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      <View style={s.actions}>
        <Pressable style={[b.secondary, { flex: 1 }]} onPress={() => setOutcome(null)}>
          <Text style={b.secondaryText}>Retake</Text>
        </Pressable>
        <Pressable
          style={[b.primary, { flex: 2 }]}
          onPress={() => {
            setPendingScan(form.id, { ...outcome, extractions: accepted });
            router.back();
          }}
        >
          <Text style={b.primaryText}>Fill {accepted.length}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
    shutterBar: { position: "absolute", bottom: 0, left: 0, right: 0, padding: 28, alignItems: "center", gap: 12 },
    hint: { color: "#fff", textAlign: "center" },
    shutter: { width: 74, height: 74, borderRadius: 37, backgroundColor: "#fff", borderWidth: 5, borderColor: "rgba(255,255,255,0.5)", alignItems: "center", justifyContent: "center" },
    summary: { marginBottom: 8 },
    item: { paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
    tier: { fontSize: 13, fontWeight: "600" },
    value: { fontSize: 18, color: c.text, marginTop: 4 },
    crop: { height: 52, marginTop: 8, borderRadius: 8, backgroundColor: c.surface },
    toggle: { marginTop: 6 },
    actions: { flexDirection: "row", gap: 10, marginTop: 16 },
  });
