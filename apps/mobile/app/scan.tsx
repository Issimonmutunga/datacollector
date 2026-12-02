import { labelOf, type FieldExtraction } from "@fastmapper/core";
import { CameraView, useCameraPermissions } from "expo-camera";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import { ActivityIndicator, Image, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, tierColors } from "../src/components/theme";
import { useAppState } from "../src/lib/AppState";
import { cropEvidence } from "../src/lib/ocr";
import { runScan, type ScanOutcome } from "../src/lib/scanPipeline";

const CLOUD_NOTE: Record<ScanOutcome["cloud"], string> = {
  used: "Hard fields double-checked in the cloud.",
  offline: "Offline — read on this phone only. Uncertain fields are left for you.",
  "not-needed": "Everything was read on this phone.",
  failed: "Cloud check unavailable — read on this phone only.",
  quota: "Your organisation's cloud scan allowance is used up — read on this phone only.",
  "not-entitled": "Read on this phone only.",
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
  if (!perm) return <ActivityIndicator style={{ marginTop: 48 }} />;
  if (!perm.granted) {
    return (
      <View style={styles.center}>
        <Text style={styles.body}>FastMapper needs the camera to read documents.</Text>
        <Pressable style={styles.primary} onPress={requestPerm}>
          <Text style={styles.primaryText}>Allow camera</Text>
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
        <View style={styles.shutterBar}>
          <Text style={styles.hint}>Fill the frame with the document, ID or label. Hold steady.</Text>
          {error ? <Text style={[styles.hint, { color: "#FFB4AB" }]}>{error}</Text> : null}
          <Pressable style={styles.shutter} onPress={capture} disabled={busy} accessibilityLabel="Take photo">
            {busy ? <ActivityIndicator color={colors.primary} /> : null}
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
  const counts = { green: 0, amber: 0, red: 0 };
  outcome.extractions.forEach((e) => counts[e.tier]++);

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.summary}>
        Found {outcome.extractions.length} answers · {counts.green} sure · {counts.amber} to check · {counts.red} unsure
      </Text>
      <Text style={styles.cloud}>{CLOUD_NOTE[outcome.cloud]}</Text>
      {outcome.extractions.map((e) => {
        const t = tierColors[e.tier];
        const off = rejected.has(e.field) || e.tier === "red";
        return (
          <View key={e.field} style={[styles.card, { borderLeftColor: t.fg, opacity: off ? 0.55 : 1 }]}>
            <View style={styles.row}>
              <Text style={styles.fieldLabel}>{fieldLabel(e)}</Text>
              <Text style={[styles.tier, { backgroundColor: t.bg, color: t.fg }]}>{t.label}</Text>
            </View>
            <Text style={styles.value}>{e.display}</Text>
            {crops[e.field] ? <Image source={{ uri: crops[e.field] }} style={styles.crop} resizeMode="contain" /> : null}
            <Text style={styles.reason}>{e.reasons.join(" · ")}</Text>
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
                <Text style={styles.link}>{rejected.has(e.field) ? "Use this answer" : "Don't use"}</Text>
              </Pressable>
            ) : null}
          </View>
        );
      })}
      <View style={styles.actions}>
        <Pressable style={styles.secondary} onPress={() => setOutcome(null)}>
          <Text style={styles.secondaryText}>Retake</Text>
        </Pressable>
        <Pressable
          style={styles.primary}
          onPress={() => {
            setPendingScan(form.id, { ...outcome, extractions: accepted });
            router.back();
          }}
        >
          <Text style={styles.primaryText}>Fill {accepted.length} answers</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 48 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24, gap: 16 },
  body: { fontSize: 16, color: colors.text, textAlign: "center" },
  shutterBar: { position: "absolute", bottom: 0, left: 0, right: 0, padding: 24, alignItems: "center", gap: 12, backgroundColor: "rgba(0,0,0,0.45)" },
  hint: { color: "#fff", textAlign: "center" },
  shutter: { width: 72, height: 72, borderRadius: 36, backgroundColor: "#fff", borderWidth: 4, borderColor: colors.primary, alignItems: "center", justifyContent: "center" },
  summary: { fontSize: 16, fontWeight: "700", color: colors.text },
  cloud: { color: colors.muted, marginBottom: 12, marginTop: 4 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 12, marginBottom: 10, borderWidth: 1, borderColor: colors.border, borderLeftWidth: 5 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  fieldLabel: { fontWeight: "600", color: colors.text, flexShrink: 1 },
  tier: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3, fontSize: 12, fontWeight: "700", overflow: "hidden" },
  value: { fontSize: 18, color: colors.text, marginTop: 6 },
  crop: { height: 56, marginTop: 8, borderRadius: 6, backgroundColor: "#eee" },
  reason: { color: colors.muted, fontSize: 12, marginTop: 6 },
  link: { color: colors.primary, fontWeight: "600", marginTop: 8 },
  actions: { flexDirection: "row", gap: 10, marginTop: 8 },
  primary: { flex: 2, backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: "center", paddingHorizontal: 16 },
  primaryText: { color: colors.primaryText, fontWeight: "700", fontSize: 16 },
  secondary: { flex: 1, borderWidth: 1, borderColor: colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: "center" },
  secondaryText: { color: colors.primary, fontWeight: "600", fontSize: 16 },
});
