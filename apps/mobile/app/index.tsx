import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors } from "../src/components/theme";
import { useAppState } from "../src/lib/AppState";
import { submissionsByStatus } from "../src/lib/db";
import { submitOutbox } from "../src/lib/odk";
import { pickAndParseXlsForm } from "../src/lib/xlsform";

export default function Home() {
  const router = useRouter();
  const { ready, forms, addForm, access } = useAppState();
  const [outbox, setOutbox] = useState(0);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      submissionsByStatus("final").then((s) => setOutbox(s.length));
    }, []),
  );

  if (!ready) return <ActivityIndicator style={{ marginTop: 48 }} />;

  const importForm = async () => {
    try {
      const f = await pickAndParseXlsForm();
      if (f) {
        await addForm(f);
        Alert.alert("Form imported", `${f.title} — ${f.fields.length} questions`);
      }
    } catch (e) {
      Alert.alert("Couldn't import", String((e as Error).message));
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const r = await submitOutbox(new Map(forms.map((f) => [f.id, f])));
      Alert.alert("Sync", `${r.sent} sent${r.failed ? `, ${r.failed} failed (will retry)` : ""}`);
      setOutbox((await submissionsByStatus("final")).length);
    } catch (e) {
      Alert.alert("Sync", String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Pressable onPress={() => router.push("/account")} style={[styles.banner, access.allowed ? styles.bannerPro : null]}>
        <Text style={[styles.bannerTitle, access.allowed && { color: colors.primaryText }]}>
          {access.allowed ? `fastmapper Pro active${access.mode === "grace" ? " (offline grace)" : ""}` : "Unlock Scan to fill"}
        </Text>
        <Text style={[styles.bannerSub, access.allowed && { color: colors.primaryText }]}>
          {access.allowed ? "Point the camera at an ID, form or label to fill questions automatically." : "Fill whole forms from a photo — your org admin can activate Pro."}
        </Text>
      </Pressable>

      <Text style={styles.h2}>Forms</Text>
      {forms.map((f) => (
        <Pressable key={f.id} style={styles.row} onPress={() => router.push({ pathname: "/form/[formId]", params: { formId: f.id } })}>
          <Text style={styles.rowTitle}>{f.title}</Text>
          <View style={styles.rowFoot}>
            <Text style={styles.rowSub}>
              {f.fields.filter((x) => x.type !== "note").length} questions · v{f.version}
            </Text>
            <Pressable hitSlop={10} onPress={() => router.push({ pathname: "/export/[formId]", params: { formId: f.id } })}>
              <Text style={styles.link}>Export</Text>
            </Pressable>
          </View>
        </Pressable>
      ))}
      <Pressable style={styles.secondary} onPress={importForm}>
        <Text style={styles.secondaryText}>+ Import XLSForm (.xlsx)</Text>
      </Pressable>

      <Text style={styles.h2}>Outbox</Text>
      <View style={styles.row}>
        <Text style={styles.rowTitle}>{outbox} finalised record{outbox === 1 ? "" : "s"} waiting</Text>
        <Pressable style={[styles.primary, (busy || !outbox) && { opacity: 0.5 }]} disabled={busy || !outbox} onPress={send}>
          <Text style={styles.primaryText}>{busy ? "Sending…" : "Send to server"}</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 8 },
  banner: { padding: 16, borderRadius: 14, backgroundColor: colors.chip },
  bannerPro: { backgroundColor: colors.primary },
  bannerTitle: { fontSize: 17, fontWeight: "700", color: colors.primary },
  bannerSub: { marginTop: 4, color: colors.text },
  h2: { fontSize: 13, fontWeight: "700", color: colors.muted, textTransform: "uppercase", marginTop: 16, letterSpacing: 0.5 },
  row: { backgroundColor: colors.card, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.border, gap: 8 },
  rowTitle: { fontSize: 16, fontWeight: "600", color: colors.text },
  rowSub: { color: colors.muted },
  rowFoot: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  link: { color: colors.primary, fontWeight: "700" },
  secondary: { padding: 14, borderRadius: 12, borderWidth: 1, borderStyle: "dashed", borderColor: colors.primary, alignItems: "center" },
  secondaryText: { color: colors.primary, fontWeight: "600" },
  primary: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  primaryText: { color: colors.primaryText, fontWeight: "700", fontSize: 16 },
});
