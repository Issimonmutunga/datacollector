import {
  choicesFor,
  isGeoKind,
  labelOf,
  type AutocompleteEngine,
  type FormField,
  type GeoKind,
  type FormSchema,
  type RecordValues,
  type Tier,
} from "@fastmapper/core";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GeoField } from "./GeoField";
import { colors, tierColors } from "./theme";

interface Props {
  form: FormSchema;
  field: FormField;
  value: string | undefined;
  record: RecordValues;
  engine: AutocompleteEngine;
  language: string;
  onChange: (value: string | undefined) => void;
  /** Set when the value came from a scan and hasn't been confirmed yet. */
  scanTier?: Tier;
  onConfirm?: () => void;
}

const SMALL_LIST = 6;

/**
 * One form question with fastmapper autocomplete: zero-typing suggestions
 * (history / conditional / last value) appear before the collector types,
 * then fuzzy + semantic + next-word completions as they type.
 */
export function SmartField({ form, field, value, record, engine, language, onChange, scanTier, onConfirm }: Props) {
  const label = labelOf(field.label, language, field.name);
  const [focused, setFocused] = useState(false);
  const [query, setQuery] = useState("");

  const isSelect = field.type === "select_one" || field.type === "select_multiple";
  const options = useMemo(() => (isSelect ? choicesFor(form, field, record) : []), [isSelect, form, field, record]);

  const input = isSelect ? query : value ?? "";
  const suggestions = useMemo(
    () => (focused || (isSelect && options.length > SMALL_LIST) ? engine.suggest({ form, field, input, record, language, limit: 6 }) : []),
    [focused, engine, form, field, input, record, language, isSelect, options.length],
  );

  if (field.type === "note") return <Text style={styles.note}>{label}</Text>;

  const header = (
    <View style={styles.headerRow}>
      <Text style={styles.label}>
        {label}
        {field.required ? <Text style={{ color: colors.danger }}> *</Text> : null}
      </Text>
      {scanTier ? (
        <Pressable onPress={onConfirm} style={[styles.badge, { backgroundColor: tierColors[scanTier].bg }]} accessibilityLabel="Confirm scanned value">
          <Text style={{ color: tierColors[scanTier].fg, fontSize: 12, fontWeight: "600" }}>
            {tierColors[scanTier].label}
            {scanTier !== "green" ? " · tap to confirm" : ""}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

  if (isGeoKind(field.type)) {
    return <GeoField field={field as FormField & { type: GeoKind }} value={value} onChange={onChange} header={header} />;
  }

  if (field.type === "select_one" || field.type === "select_multiple") {
    const selected = new Set((value ?? "").split(" ").filter(Boolean));
    const toggle = (name: string) => {
      if (field.type === "select_one") return onChange(selected.has(name) ? undefined : name);
      const next = new Set(selected);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      onChange(next.size ? [...next].join(" ") : undefined);
    };
    const small = options.length <= SMALL_LIST;
    const shown = small ? options.map((c) => ({ value: c.name, label: labelOf(c.label, language, c.name) })) : suggestions;
    const selectedLabels = options.filter((c) => selected.has(c.name)).map((c) => labelOf(c.label, language, c.name));
    return (
      <View style={styles.card}>
        {header}
        {!small ? (
          <>
            {selectedLabels.length ? <Text style={styles.selected}>✓ {selectedLabels.join(", ")}</Text> : null}
            <TextInput
              style={styles.input}
              placeholder={`Search ${options.length.toLocaleString()} options…`}
              value={query}
              onChangeText={setQuery}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              autoCorrect={false}
            />
          </>
        ) : null}
        <View style={styles.chips}>
          {shown.map((s) => (
            <Pressable key={s.value} onPress={() => (toggle(s.value), setQuery(""))} style={[styles.chip, selected.has(s.value) && styles.chipOn]}>
              <Text style={[styles.chipText, selected.has(s.value) && { color: colors.primaryText }]}>{s.label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    );
  }

  if (field.type === "text" || field.type === "integer" || field.type === "decimal" || field.type === "date" || field.type === "barcode") {
    return (
      <View style={styles.card}>
        {header}
        <TextInput
          style={styles.input}
          value={value ?? ""}
          onChangeText={(t) => onChange(t || undefined)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          keyboardType={field.type === "integer" || field.type === "decimal" ? "numeric" : "default"}
          placeholder={field.type === "date" ? "YYYY-MM-DD" : undefined}
          autoCorrect={false}
        />
        {suggestions.length ? (
          <View style={styles.chips}>
            {suggestions
              .filter((s) => s.value !== value)
              .map((s) => (
                <Pressable key={s.value} onPress={() => onChange(s.value)} style={styles.chip}>
                  <Text style={styles.chipText}>{s.label}</Text>
                </Pressable>
              ))}
            {field.type === "date" ? (
              <Pressable onPress={() => onChange(new Date().toISOString().slice(0, 10))} style={styles.chip}>
                <Text style={styles.chipText}>Today</Text>
              </Pressable>
            ) : null}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.card}>
      {header}
      <Text style={styles.muted}>“{field.type}” questions are coming in a later fastmapper release.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: 12, padding: 14, marginBottom: 10, borderWidth: 1, borderColor: colors.border },
  headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8 },
  label: { fontSize: 16, fontWeight: "600", color: colors.text, flexShrink: 1 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10, fontSize: 16, color: colors.text },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
  chip: { backgroundColor: colors.chip, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 8, minHeight: 36, justifyContent: "center" },
  chipOn: { backgroundColor: colors.primary },
  chipText: { color: colors.primary, fontSize: 15 },
  badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 4 },
  selected: { color: colors.primary, marginBottom: 6, fontWeight: "600" },
  note: { fontSize: 15, color: colors.muted, marginVertical: 8 },
  muted: { color: colors.muted },
});
