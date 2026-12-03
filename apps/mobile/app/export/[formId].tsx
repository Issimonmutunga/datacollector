import { geoFieldsOf, labelOf, parseOdkGeo } from "@fastmapper/core";
import { Stack, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { colors } from "../../src/components/theme";
import { useAppState } from "../../src/lib/AppState";
import { submissionsForForm, type Submission } from "../../src/lib/db";
import { buildExport, canSaveToFolder, saveToFolder, shareExport, writeAppCopy, type ExportFormat } from "../../src/lib/exportFiles";

/** Export a form's records as GeoJSON (one file per GPS question) or CSV. */
export default function ExportScreen() {
  const { formId } = useLocalSearchParams<{ formId: string }>();
  const { formById } = useAppState();
  const form = formById(formId);
  const [includeDrafts, setIncludeDrafts] = useState(false);
  const [subs, setSubs] = useState<Submission[] | null>(null);
  const [busy, setBusy] = useState(false);

  useFocusEffect(
    useCallback(() => {
      submissionsForForm(formId, includeDrafts ? ["draft", "final", "sent"] : ["final", "sent"]).then(setSubs);
    }, [formId, includeDrafts]),
  );

  if (!form) return <Text style={{ padding: 16 }}>Form not found.</Text>;
  if (!subs) return <ActivityIndicator style={{ marginTop: 48 }} />;

  const lang = form.defaultLanguage;
  const geoFields = geoFieldsOf(form);

  const run = async (format: ExportFormat, where: "folder" | "share") => {
    setBusy(true);
    try {
      const file = buildExport(form, subs, format);
      if (where === "share") {
        await shareExport(file);
      } else {
        writeAppCopy(file);
        const folder = await saveToFolder(file);
        if (folder) Alert.alert("Saved", `${file.name}\nsaved to ${folder}.`);
      }
    } catch (e) {
      Alert.alert("Export failed", String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const Actions = ({ format }: { format: ExportFormat }) => (
    <View style={styles.actions}>
      {canSaveToFolder ? (
        <Pressable style={[styles.primary, busy && styles.dim]} disabled={busy || !subs.length} onPress={() => run(format, "folder")}>
          <Text style={styles.primaryText}>Save to phone</Text>
        </Pressable>
      ) : null}
      <Pressable style={[styles.secondary, busy && styles.dim]} disabled={busy || !subs.length} onPress={() => run(format, "share")}>
        <Text style={styles.secondaryText}>{canSaveToFolder ? "Share…" : "Save or share…"}</Text>
      </Pressable>
    </View>
  );

  return (
    <>
      <Stack.Screen options={{ title: `Export · ${form.title}` }} />
      <ScrollView contentContainerStyle={styles.page}>
        <View style={styles.card}>
          <Text style={styles.title}>
            {subs.length} record{subs.length === 1 ? "" : "s"}
          </Text>
          <View style={styles.switchRow}>
            <Text style={styles.body}>Include unfinished drafts</Text>
            <Switch value={includeDrafts} onValueChange={setIncludeDrafts} trackColor={{ true: colors.primary }} />
          </View>
        </View>

        {geoFields.map((f) => {
          const withGeo = subs.filter((s) => parseOdkGeo(s.values[f.name]).length).length;
          const kindName = f.type === "geopoint" ? "points" : f.type === "geotrace" ? "lines" : "areas (polygons)";
          return (
            <View key={f.name} style={styles.card}>
              <Text style={styles.title}>GeoJSON · {labelOf(f.label, lang, f.name)}</Text>
              <Text style={styles.body}>
                {withGeo} of {subs.length} records have {kindName}. Opens in QGIS, ArcGIS, Google Earth Pro and geojson.io; every other answer is
                included as attributes.
              </Text>
              <Actions format={{ kind: "geojson", field: f.name }} />
            </View>
          );
        })}

        <View style={styles.card}>
          <Text style={styles.title}>CSV · all questions</Text>
          <Text style={styles.body}>
            For Excel or Google Sheets. GPS points become latitude / longitude / altitude / accuracy columns; lines and areas are WKT, which QGIS can load as
            a layer.
          </Text>
          <Actions format={{ kind: "csv" }} />
        </View>

        <Text style={styles.note}>A copy of every export is also kept inside fastmapper. Coordinates are WGS 84 (EPSG:4326).</Text>
      </ScrollView>
    </>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10, paddingBottom: 40 },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 14, borderWidth: 1, borderColor: colors.border, gap: 8 },
  title: { fontSize: 16, fontWeight: "700", color: colors.text },
  body: { color: colors.text, flexShrink: 1 },
  note: { color: colors.muted, fontSize: 13 },
  switchRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  actions: { flexDirection: "row", gap: 8, marginTop: 4 },
  primary: { flex: 1, backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  primaryText: { color: colors.primaryText, fontWeight: "700" },
  secondary: { flex: 1, borderWidth: 1, borderColor: colors.primary, borderRadius: 10, paddingVertical: 12, alignItems: "center" },
  secondaryText: { color: colors.primary, fontWeight: "700" },
  dim: { opacity: 0.5 },
});
