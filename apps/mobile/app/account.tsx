import { useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { colors } from "../src/components/theme";
import { activate, apiUrl, setApiUrl } from "../src/lib/api";
import { useAppState } from "../src/lib/AppState";
import { getOdkTarget, setOdkTarget } from "../src/lib/odk";

/**
 * Paywall + settings. FastMapper Pro is sold to organisations off-store, so
 * the app only *activates* a licence (no purchase UI) — compliant with App
 * Store 3.1.3(c) enterprise services and Google Play consumption-only rules.
 */
export default function Account() {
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
      Alert.alert(
        claims.features.includes("scan_autocomplete") ? "FastMapper Pro active" : "Activated",
        claims.features.includes("scan_autocomplete")
          ? `Scan to fill is on. ${claims.scanQuota ?? 0} cloud checks left this month for your organisation.`
          : "Your organisation doesn't have Scan to fill yet — ask your admin.",
      );
    } catch (e) {
      Alert.alert("Activation failed", String((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
      <View style={styles.hero}>
        <Text style={styles.heroTitle}>Scan to fill</Text>
        <Text style={styles.heroBody}>
          Point your camera at an ID card, a paper form, a meter or a product label. FastMapper reads it on your phone — even offline — fills the
          questions, and only asks you to check the answers it isn't sure about.
        </Text>
        {["Reads ID card & passport MRZ with check-digit verification", "English, French & Swahili labels", "Shows where each answer came from", "Cloud double-check for hard fields when online"].map((b) => (
          <Text key={b} style={styles.bullet}>
            ✓ {b}
          </Text>
        ))}
        <Text style={styles.status}>
          {access.allowed
            ? `Active${access.mode === "grace" ? " — offline grace period, connect to refresh" : ""}`
            : access.reason === "expired"
              ? "Your licence has expired."
              : "Not active on this device."}
        </Text>
      </View>

      <Text style={styles.h2}>Activate with your organisation</Text>
      <TextInput style={styles.input} placeholder="Organisation key (from your admin)" value={orgKey} onChangeText={setOrgKey} autoCapitalize="none" autoCorrect={false} />
      <TextInput style={styles.input} placeholder="Your enumerator ID" value={userId} onChangeText={setUserId} autoCapitalize="none" />
      <Pressable style={[styles.primary, (busy || !orgKey || !userId) && { opacity: 0.5 }]} disabled={busy || !orgKey || !userId} onPress={onActivate}>
        <Text style={styles.primaryText}>{busy ? "Activating…" : "Activate"}</Text>
      </Pressable>

      <Text style={styles.h2}>Servers</Text>
      <Text style={styles.label}>FastMapper API</Text>
      <TextInput style={styles.input} value={server} onChangeText={setServer} autoCapitalize="none" autoCorrect={false} />
      <Text style={styles.label}>ODK Central / Kobo submission link</Text>
      <TextInput
        style={styles.input}
        value={odk}
        onChangeText={setOdk}
        placeholder="https://central.example.org/v1/key/<token>/projects/1"
        autoCapitalize="none"
        autoCorrect={false}
        onEndEditing={() => setOdkTarget(odk)}
      />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { padding: 16, gap: 10, paddingBottom: 48 },
  hero: { backgroundColor: colors.primary, borderRadius: 16, padding: 18, gap: 6 },
  heroTitle: { color: colors.primaryText, fontSize: 22, fontWeight: "800" },
  heroBody: { color: colors.primaryText, fontSize: 15, lineHeight: 21 },
  bullet: { color: colors.primaryText },
  status: { color: colors.primaryText, fontWeight: "700", marginTop: 8 },
  h2: { fontSize: 13, fontWeight: "700", color: colors.muted, textTransform: "uppercase", marginTop: 16, letterSpacing: 0.5 },
  label: { color: colors.muted },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: 12, fontSize: 16, color: colors.text },
  primary: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 14, alignItems: "center" },
  primaryText: { color: colors.primaryText, fontWeight: "700", fontSize: 16 },
});
