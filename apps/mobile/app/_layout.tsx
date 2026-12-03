import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { colors } from "../src/components/theme";
import { AppStateProvider } from "../src/lib/AppState";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <AppStateProvider>
        <StatusBar style="dark" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.bg },
            headerTintColor: colors.text,
            contentStyle: { backgroundColor: colors.bg },
          }}
        >
          <Stack.Screen name="index" options={{ title: "fastmapper" }} />
          <Stack.Screen name="form/[formId]" options={{ title: "Collect" }} />
          <Stack.Screen name="scan" options={{ title: "Scan to fill", presentation: "modal" }} />
          <Stack.Screen name="export/[formId]" options={{ title: "Export" }} />
          <Stack.Screen name="account" options={{ title: "Account & Pro" }} />
        </Stack>
      </AppStateProvider>
    </SafeAreaProvider>
  );
}
