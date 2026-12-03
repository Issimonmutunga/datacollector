import { geoFieldsOf, labelOf } from "@fastmapper/core";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { base, useStyles, useTheme, type Palette } from "../../src/components/theme";
import { useAppState } from "../../src/lib/AppState";
import { submissionsForForm, type Submission } from "../../src/lib/db";
import { buildExport, canSaveToFolder, saveToFolder, shareExport, writeAppCopy, type ExportFormat } from "../../src/lib/exportFiles";

/** Export a form's records as GeoJSON (one file per GPS question) or CSV. */
export default function ExportScreen() {
  const { formId } = useLocalSearchParams<{ formId: string }>();
  const { formById } = useAppState();
  const { c } = useTheme();
  const b = useStyles(base);
  const s = useStyles(makeStyles);
  const form = formById(formId);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [subs, setSubs] = useState<Submission[] | null>(null);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      submissionsForForm(formId, includeDrafts ? ["draft", "final", "sent"] : ["final", "sent"]).then(setSubs);
    }, [formId, includeDrafts]),
  );

  if (!form) return null;
  if (!subs) return <ActivityIndicator style={{ marginTop: 48 }} color={c.text} />;

  const run = async (format: ExportFormat, where: "folder" | "share") => {
    setBusy(true);
    try {
      const file = buildExport(form, subs, format);
      if (where === "share") await shareExport(file);
      else {
        writeAppCopy(file);
        if (await saveToFolder(file)) Alert.alert("Saved", file.name);
      }
    } catch (e) {
      Alert.alert("Export failed", String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const off = busy || !subs.length;
  const formats: { key: string; title: string; format: ExportFormat }[] = [
    ...geoFieldsOf(form).map((f) => ({ key: f.name, title: labelOf(f.label, form.defaultLanguage, f.name), format: { kind: "geojson", field: f.name } as ExportFormat })),
    { key: "_csv", title: "All answers", format: { kind: "csv" } },
  ];

  return (
    <>
      <Stack.Screen options={{ title: form.title }} />
      <ScrollView contentContainerStyle={b.page}>
        <View style={s.row}>
          <Text style={s.title}>
            {subs.length} record{subs.length === 1 ? "" : "s"}
          </Text>
          <Text style={b.muted}>Drafts</Text>
          <Switch value={includeDrafts} onValueChange={setIncludeDrafts} trackColor={{ true: c.accent, false: c.border }} thumbColor={c.bg} />
        </View>

        {formats.map(({ key, title, format }) => (
          <View key={key} style={s.item}>
            <View style={{ flex: 1 }}>
              <Text style={s.title}>{title}</Text>
              <Text style={b.muted}>{format.kind === "geojson" ? "GeoJSON" : "CSV"}</Text>
            </View>
            {canSaveToFolder ? (
              <Pressable style={[b.chip, off && b.disabled]} disabled={off} onPress={() => run(format, "folder")}>
                <Text style={b.chipText}>Save</Text>
              </Pressable>
            ) : null}
            <Pressable style={[b.chip, off && b.disabled]} disabled={off} onPress={() => run(format, "share")}>
              <Text style={b.chipText}>Share</Text>
            </Pressable>
          </View>
        ))}
      </ScrollView>
    </>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    row: { flexDirection: "row", alignItems: "center", gap: 8, paddingBottom: 12 },
    title: { fontSize: 16, color: c.text, flex: 1 },
    item: { flexDirection: "row", alignItems: "center", gap: 8, paddingVertical: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: c.border },
  });
