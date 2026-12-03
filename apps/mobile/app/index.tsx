import { Stack, useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { base, useStyles, useTheme, type Palette } from "../src/components/theme";
import { useAppState } from "../src/lib/AppState";
import { submissionsByStatus } from "../src/lib/db";
import { submitOutbox } from "../src/lib/odk";
import { pickAndParseXlsForm } from "../src/lib/xlsform";

export default function Home() {
  const router = useRouter();
  const { c, scheme, toggle } = useTheme();
  const b = useStyles(base);
  const s = useStyles(makeStyles);
  const { ready, forms, addForm } = useAppState();
  const [outbox, setOutbox] = useState(0);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      submissionsByStatus("final").then((x) => setOutbox(x.length));
    }, []),
  );

  const header = (
    <Stack.Screen
      options={{
        headerRight: () => (
          <View style={s.headerBtns}>
            <Pressable onPress={toggle} hitSlop={10} accessibilityLabel={scheme === "dark" ? "Light mode" : "Dark mode"}>
              <Text style={s.icon}>{scheme === "dark" ? "☀︎" : "☾"}</Text>
            </Pressable>
            <Pressable onPress={() => router.push("/account")} hitSlop={10} accessibilityLabel="Settings">
              <Text style={s.icon}>{"⚙︎"}</Text>
            </Pressable>
          </View>
        ),
      }}
    />
  );

  if (!ready) return <ActivityIndicator style={{ marginTop: 48 }} color={c.text} />;

  const importForm = async () => {
    try {
      const f = await pickAndParseXlsForm();
      if (f) await addForm(f);
    } catch (e) {
      Alert.alert("Couldn't import", String((e as Error).message));
    }
  };

  const send = async () => {
    setBusy(true);
    try {
      const r = await submitOutbox(new Map(forms.map((f) => [f.id, f])));
      if (r.failed) Alert.alert("Not all sent", `${r.sent} sent, ${r.failed} will retry.`);
      setOutbox((await submissionsByStatus("final")).length);
    } catch (e) {
      Alert.alert("Couldn't send", String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {header}
      <ScrollView contentContainerStyle={b.page}>
        {forms.map((f, i) => (
          <View key={f.id}>
            {i ? <View style={b.divider} /> : null}
            <View style={s.row}>
              <Pressable style={s.rowMain} onPress={() => router.push({ pathname: "/form/[formId]", params: { formId: f.id } })}>
                <Text style={s.rowTitle}>{f.title}</Text>
              </Pressable>
              <Pressable hitSlop={10} onPress={() => router.push({ pathname: "/export/[formId]", params: { formId: f.id } })}>
                <Text style={b.muted}>Export</Text>
              </Pressable>
            </View>
          </View>
        ))}
        <Pressable onPress={importForm} style={s.add}>
          <Text style={b.muted}>+ Import form</Text>
        </Pressable>
      </ScrollView>
      {outbox ? (
        <View style={s.bottom}>
          <Pressable style={[b.primary, busy && b.disabled]} disabled={busy} onPress={send}>
            <Text style={b.primaryText}>{busy ? "Sending…" : `Send ${outbox}`}</Text>
          </Pressable>
        </View>
      ) : null}
    </>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    headerBtns: { flexDirection: "row", gap: 20, alignItems: "center" },
    icon: { fontSize: 20, color: c.text },
    row: { flexDirection: "row", alignItems: "center", gap: 12 },
    rowMain: { flex: 1, paddingVertical: 16 },
    rowTitle: { fontSize: 17, color: c.text },
    add: { paddingVertical: 16 },
    bottom: { padding: 16 },
  });
