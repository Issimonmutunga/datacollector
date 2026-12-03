import {
  choicesFor,
  isGeoKind,
  labelOf,
  type AutocompleteEngine,
  type FormField,
  type FormSchema,
  type GeoKind,
  type RecordValues,
  type Tier,
} from "@fastmapper/core";
import { useMemo, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { GeoField } from "./GeoField";
import { base, tierLabel, useStyles, useTheme } from "./theme";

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
  const { c } = useTheme();
  const b = useStyles(base);
  const s = useStyles(makeStyles);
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

  if (field.type === "note") return <Text style={[b.muted, s.block]}>{label}</Text>;

  const header = (
    <View style={s.headerRow}>
      <Text style={b.label}>
        {label}
        {field.required ? <Text style={{ color: c.danger }}> *</Text> : null}
      </Text>
      {scanTier && scanTier !== "green" ? (
        <Pressable onPress={onConfirm} hitSlop={8} style={[s.badge, { backgroundColor: c.tier[scanTier].bg }]} accessibilityLabel="Confirm scanned answer">
          <Text style={[s.badgeText, { color: c.tier[scanTier].fg }]}>{tierLabel[scanTier]}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  if (isGeoKind(field.type)) {
    return (
      <View style={s.block}>
        <GeoField field={field as FormField & { type: GeoKind }} value={value} onChange={onChange} header={header} />
      </View>
    );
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
    const shown = small ? options.map((o) => ({ value: o.name, label: labelOf(o.label, language, o.name) })) : suggestions;
    const selectedLabels = options.filter((o) => selected.has(o.name)).map((o) => labelOf(o.label, language, o.name));
    return (
      <View style={s.block}>
        {header}
        {!small ? (
          <TextInput
            style={b.input}
            placeholder={selectedLabels.length ? selectedLabels.join(", ") : "Search"}
            placeholderTextColor={selectedLabels.length ? c.text : c.muted}
            value={query}
            onChangeText={setQuery}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            autoCorrect={false}
          />
        ) : null}
        <View style={s.chips}>
          {shown.map((o) => {
            const on = selected.has(o.value);
            return (
              <Pressable key={o.value} onPress={() => (toggle(o.value), setQuery(""))} style={[b.chip, on && b.chipOn]}>
                <Text style={[b.chipText, on && b.chipTextOn]}>{o.label}</Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    );
  }

  if (field.type === "text" || field.type === "integer" || field.type === "decimal" || field.type === "date" || field.type === "barcode") {
    const chips = suggestions.filter((x) => x.value !== value);
    return (
      <View style={s.block}>
        {header}
        <TextInput
          style={b.input}
          value={value ?? ""}
          onChangeText={(t) => onChange(t || undefined)}
          onFocus={() => setFocused(true)}
          onBlur={() => setTimeout(() => setFocused(false), 150)}
          keyboardType={field.type === "integer" || field.type === "decimal" ? "numeric" : "default"}
          placeholder={field.type === "date" ? "YYYY-MM-DD" : undefined}
          placeholderTextColor={c.muted}
          autoCorrect={false}
        />
        {focused && (chips.length || field.type === "date") ? (
          <View style={s.chips}>
            {field.type === "date" ? (
              <Pressable onPress={() => onChange(new Date().toISOString().slice(0, 10))} style={b.chip}>
                <Text style={b.chipText}>Today</Text>
              </Pressable>
            ) : null}
            {chips.map((x) => (
              <Pressable key={x.value} onPress={() => onChange(x.value)} style={b.chip}>
                <Text style={b.chipText}>{x.label}</Text>
              </Pressable>
            ))}
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <View style={s.block}>
      {header}
      <Text style={b.muted}>Not supported yet</Text>
    </View>
  );
}

const makeStyles = () =>
  StyleSheet.create({
    block: { marginBottom: 22 },
    headerRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: 8, gap: 8 },
    chips: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 },
    badge: { borderRadius: 999, paddingHorizontal: 10, paddingVertical: 3 },
    badgeText: { fontSize: 13, fontWeight: "600" },
  });
