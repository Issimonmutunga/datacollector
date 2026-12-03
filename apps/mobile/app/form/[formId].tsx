import { labelOf, type RecordValues, type Tier } from "@fastmapper/core";
import { randomUUID } from "expo-crypto";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SmartField } from "../../src/components/SmartField";
import { base, useStyles, type Palette } from "../../src/components/theme";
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
  const b = useStyles(base);
  const s = useStyles(makeStyles);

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
      if (missing.length) {
        const names = form.fields.filter((f) => missing.includes(f.name)).map((f) => labelOf(f.label, lang, f.name));
        return Alert.alert("Missing", names.join("\n"));
      }
      if (unconfirmed) return Alert.alert(`${unconfirmed} to check`, "Tap “Check” on each scanned answer.");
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
          headerRight: access.allowed
            ? () => (
                <Pressable onPress={() => router.push({ pathname: "/scan", params: { formId: form.id, lang } })} hitSlop={12}>
                  <Text style={b.link}>Scan</Text>
                </Pressable>
              )
            : undefined,
        }}
      />
      <ScrollView contentContainerStyle={b.page} keyboardShouldPersistTaps="handled">
        {form.languages.length > 1 ? (
          <View style={s.langs}>
            {form.languages.map((l) => (
              <Pressable key={l} onPress={() => setLang(l)} hitSlop={8}>
                <Text style={l === lang ? s.langOn : s.lang}>{(l.match(/\((\w+)\)/)?.[1] ?? l).toUpperCase()}</Text>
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
        <View style={s.actions}>
          <Pressable style={[b.secondary, { flex: 1 }]} onPress={() => save("draft")}>
            <Text style={b.secondaryText}>Save</Text>
          </Pressable>
          <Pressable style={[b.primary, { flex: 2 }]} onPress={() => save("final")}>
            <Text style={b.primaryText}>Finalise</Text>
          </Pressable>
        </View>
      </ScrollView>
    </>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    langs: { flexDirection: "row", gap: 16, marginBottom: 8, justifyContent: "flex-end" },
    lang: { color: c.muted, fontWeight: "600" },
    langOn: { color: c.text, fontWeight: "700", textDecorationLine: "underline" },
    actions: { flexDirection: "row", gap: 10, marginTop: 20 },
  });
