import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { base, useStyles, useTheme, type Palette, type ThemeMode } from "../src/components/theme";
import { activate, apiUrl, setApiUrl } from "../src/lib/api";
import { useAppState } from "../src/lib/AppState";
import { getOdkTarget, setOdkTarget } from "../src/lib/odk";

/**
 * Settings. fastmapper Pro is sold to organisations off-store, so the app only
 * *activates* a licence (no purchase UI), which is compliant with App Store
 * 3.1.3(c) enterprise services and Google Play consumption-only rules.
 */
export default function Settings() {
  const { c, mode, setMode } = useTheme();
  const b = useStyles(base);
  const s = useStyles(makeStyles);
  const { access, refreshAccess } = useAppState();
  const [orgKey, setOrgKey] = useState("");
  const [userId, setUserId] = useState("");
  const [server, setServer] = useState("");
  const [odk, setOdk] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiUrl().then(setServer);
    getOdkTarget().then((v) => setOdk(v ?? ""));
  }, []);

  const onActivate = async () => {
    setBusy(true);
    try {
      await setApiUrl(server);
      const claims = await activate(orgKey.trim(), userId.trim());
      await refreshAccess();
      if (!claims.features.includes("scan_autocomplete")) Alert.alert("Scan to fill isn't on for your organisation.");
      setOrgKey("");
    } catch (e) {
      Alert.alert("Couldn't activate", String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  const status = access.allowed ? (access.mode === "grace" ? "On (offline)" : "On") : access.reason === "expired" ? "Expired" : "Off";

  return (
    <ScrollView contentContainerStyle={b.page} keyboardShouldPersistTaps="handled">
      <Text style={s.h}>Appearance</Text>
      <View style={s.segment}>
        {(["system", "light", "dark"] as ThemeMode[]).map((m) => (
          <Pressable key={m} onPress={() => setMode(m)} style={[s.seg, mode === m && s.segOn]} accessibilityState={{ selected: mode === m }}>
            <Text style={[s.segText, mode === m && { color: c.onAccent }]}>{m[0]!.toUpperCase() + m.slice(1)}</Text>
          </Pressable>
        ))}
      </View>

      <View style={s.headRow}>
        <Text style={s.h}>Scan to fill</Text>
        <Text style={[b.muted, s.hRight]}>{status}</Text>
      </View>
      {!access.allowed ? (
        <>
          <TextInput style={b.input} placeholder="Organisation key" placeholderTextColor={c.muted} value={orgKey} onChangeText={setOrgKey} autoCapitalize="none" autoCorrect={false} />
          <TextInput style={[b.input, s.gap]} placeholder="Your ID" placeholderTextColor={c.muted} value={userId} onChangeText={setUserId} autoCapitalize="none" />
          <Pressable style={[b.primary, s.gap, (busy || !orgKey || !userId) && b.disabled]} disabled={busy || !orgKey || !userId} onPress={onActivate}>
            <Text style={b.primaryText}>{busy ? "Activating…" : "Activate"}</Text>
          </Pressable>
        </>
      ) : null}

      <Text style={s.h}>Send to</Text>
      <TextInput
        style={b.input}
        value={odk}
        onChangeText={setOdk}
        placeholder="ODK Central / Kobo link"
        placeholderTextColor={c.muted}
        autoCapitalize="none"
        autoCorrect={false}
        onEndEditing={() => setOdkTarget(odk)}
      />

      <Text style={s.h}>fastmapper server</Text>
      <TextInput style={b.input} value={server} onChangeText={setServer} onEndEditing={() => setApiUrl(server)} autoCapitalize="none" autoCorrect={false} />
    </ScrollView>
  );
}

const makeStyles = (c: Palette) =>
  StyleSheet.create({
    h: { fontSize: 13, fontWeight: "600", color: c.muted, marginTop: 24, marginBottom: 8 },
    headRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline" },
    hRight: { marginTop: 24 },
    gap: { marginTop: 8 },
    segment: { flexDirection: "row", backgroundColor: c.surface, borderRadius: 999, padding: 3 },
    seg: { flex: 1, paddingVertical: 9, borderRadius: 999, alignItems: "center" },
    segOn: { backgroundColor: c.accent },
    segText: { color: c.text, fontWeight: "600" },
  });
