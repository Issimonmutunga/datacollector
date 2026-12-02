import type { RecordValues, Tier } from "@fastmapper/core";
import { randomUUID } from "expo-crypto";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SmartField } from "../../src/components/SmartField";
import { colors } from "../../src/components/theme";
import { useAppState } from "../../src/lib/AppState";
import { saveSubmission, type Submission } from "../../src/lib/db";

interface ScanMeta {
  tier: Tier;
  source: string;
  confidence: number;
  confirmed: boolean;
}

export default function FormScreen() {
  const { formId } = useLocalSearchParams<{ formId: string }>();
  const router = useRouter();
  const { formById, engine, history, saveHistory, access, pendingScan, setPendingScan } = useAppState();
  const form = formById(formId);
  const [values, setValues] = useState<RecordValues>({});
  const [scanMeta, setScanMeta] = useState<Record<string, ScanMeta>>({});
  const [lang, setLang] = useState(form?.defaultLanguage ?? "default");

  // Apply results handed back from the scan screen.
  useFocusEffect(
    useCallback(() => {
      const outcome = pendingScan[formId];
      if (!outcome) return;
      setPendingScan(formId, undefined);
      setValues((prev) => {
        const next = { ...prev };
        for (const e of outcome.extractions) if (!next[e.field]) next[e.field] = e.value;
        return next;
      });
      setScanMeta((prev) => {
        const next = { ...prev };
        for (const e of outcome.extractions) next[e.field] = { tier: e.tier, source: e.source, confidence: e.confidence, confirmed: e.tier === "green" };
        return next;
      });
    }, [pendingScan, formId, setPendingScan]),
  );

  if (!form) return <Text style={{ padding: 16 }}>Form not found.</Text>;

  const setValue = (name: string, v: string | undefined) => {
    setValues((prev) => ({ ...prev, [name]: v }));
    // Editing a scanned value counts as confirming it.
    setScanMeta((prev) => (prev[name] ? { ...prev, [name]: { ...prev[name]!, confirmed: true } } : prev));
  };

  const unconfirmed = Object.entries(scanMeta).filter(([k, m]) => !m.confirmed && values[k]).length;

  const save = async (status: "draft" | "final") => {
    if (status === "final") {
      const missing = form.fields.filter((f) => f.required && !values[f.name]).map((f) => f.name);
      if (missing.length) return Alert.alert("Required questions", `Please answer: ${missing.join(", ")}`);
      if (unconfirmed) return Alert.alert("Check scanned answers", `${unconfirmed} scanned answer(s) are marked “Check”. Tap the badge to confirm or edit them.`);
    }
    const sub: Submission = {
      id: `uuid:${randomUUID()}`,
      formId: form.id,
      values,
      status,
      createdAt: Date.now(),
      provenance: scanMeta,
    };
    await saveSubmission(sub);
    if (status === "final") {
      history.recordSubmission(form, values); // learn for next time
      await saveHistory();
    }
    router.back();
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: form.title,
          headerRight: () => (
            <Pressable onPress={() => router.push(access.allowed ? { pathname: "/scan", params: { formId: form.id, lang } } : "/account")} hitSlop={12}>
              <Text style={styles.headerBtn}>{access.allowed ? "Scan" : "Scan · Pro"}</Text>
            </Pressable>
          ),
        }}
      />
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        {form.languages.length > 1 ? (
          <View style={styles.langs}>
            {form.languages.map((l) => (
              <Pressable key={l} onPress={() => setLang(l)} style={[styles.lang, l === lang && styles.langOn]}>
                <Text style={{ color: l === lang ? colors.primaryText : colors.primary }}>{l.replace(/\s*\(.*\)/, "")}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
        {form.fields.map((f) => (
          <SmartField
            key={f.name}
            form={form}
            field={f}
            value={values[f.name]}
            record={values}
            engine={engine}
            language={lang}
            onChange={(v) => setValue(f.name, v)}
            scanTier={scanMeta[f.name] && !scanMeta[f.name]!.confirmed ? scanMeta[f.name]!.tier : undefined}
            onConfirm={() => setScanMeta((p) => ({ ...p, [f.name]: { ...p[f.name]!, confirmed: true } }))}
          />
        ))}
        <View style={styles.actions}>
          <Pressable style={styles.secondary} onPress={() => save("draft")}>
            <Text style={styles.secondaryText}>Save draft</Text>
          </Pressable>
          <Pressable style={styles.primary} onPress={() => save("final")}>
            <Text style={styles.primaryText}>Finalise{unconfirmed ? ` (${unconfirmed} to check)` : ""}</Text>
          </Pressable>
        </View>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, paddingBottom: 48 },
  headerBtn: { color: colors.primary, fontWeight: "700", fontSize: 16 },
  langs: { flexDirection: "row", gap: 8, marginBottom: 12 },
  lang: { borderRadius: 999, borderWidth: 1, borderColor: colors.primary, paddingHorizontal: 12, paddingVertical: 6 },
  langOn: { backgroundColor: colors.primary },
  actions: { flexDirection: "row", gap: 10, marginTop: 12 },
  primary: { flex: 2, backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: "center" },
  primaryText: { color: colors.primaryText, fontWeight: "700", fontSize: 16 },
  secondary: { flex: 1, borderWidth: 1, borderColor: colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: "center" },
  secondaryText: { color: colors.primary, fontWeight: "600", fontSize: 16 },
});
