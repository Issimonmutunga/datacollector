import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { ThemeProvider, useTheme } from "../src/components/theme";
import { AppStateProvider } from "../src/lib/AppState";

function Navigator() {
  const { c, scheme } = useTheme();
  return (
    <>
      <StatusBar style={scheme === "dark" ? "light" : "dark"} />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.bg },
          headerTintColor: c.text,
          headerShadowVisible: false,
          headerTitleStyle: { fontWeight: "600" },
          contentStyle: { backgroundColor: c.bg },
        }}
      >
        <Stack.Screen name="index" options={{ title: "fastmapper" }} />
        <Stack.Screen name="form/[formId]" options={{ title: "" }} />
        <Stack.Screen name="scan" options={{ title: "Scan", presentation: "modal" }} />
        <Stack.Screen name="export/[formId]" options={{ title: "Export" }} />
        <Stack.Screen name="account" options={{ title: "Settings" }} />
      </Stack>
    </>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <ThemeProvider>
        <AppStateProvider>
          <Navigator />
        </AppStateProvider>
      </ThemeProvider>
    </SafeAreaProvider>
  );
}
