import type { CloudResponse, EntitlementClaims, EscalationRequest } from "@fastmapper/core";
import Constants from "expo-constants";
import * as SecureStore from "expo-secure-store";

const TOKEN_KEY = "fm_entitlement_token";
const API_KEY_KEY = "fm_org_api_key";
const API_URL_KEY = "fm_api_url";

export async function apiUrl(): Promise<string> {
  return (await SecureStore.getItemAsync(API_URL_KEY)) ?? (Constants.expoConfig?.extra?.apiUrl as string | undefined) ?? "http://10.0.2.2:8787";
}

export async function setApiUrl(url: string): Promise<void> {
  await SecureStore.setItemAsync(API_URL_KEY, url.replace(/\/+$/, ""));
}

export const getToken = () => SecureStore.getItemAsync(TOKEN_KEY);

/**
 * Activate FastMapper Pro with the org key the admin provisioned (no in-app
 * purchase: org licences are sold off-store — App Store 3.1.3(c), Play
 * "consumption-only"). Token is refreshed whenever online.
 */
export async function activate(orgApiKey: string, userId: string): Promise<EntitlementClaims> {
  const res = await fetch(`${await apiUrl()}/v1/auth/token`, {
    method: "POST",
    headers: { authorization: `Bearer ${orgApiKey}`, "content-type": "application/json" },
    body: JSON.stringify({ userId }),
  });
  if (!res.ok) throw new Error(res.status === 401 ? "That organisation key was not recognised." : `Activation failed (${res.status})`);
  const json = (await res.json()) as { token: string; claims: EntitlementClaims };
  await SecureStore.setItemAsync(TOKEN_KEY, json.token);
  await SecureStore.setItemAsync(API_KEY_KEY, orgApiKey);
  await SecureStore.setItemAsync("fm_user_id", userId);
  return json.claims;
}

/** Best-effort refresh on app start / reconnect; keeps the cached token on failure (offline grace). */
export async function refreshToken(): Promise<void> {
  const key = await SecureStore.getItemAsync(API_KEY_KEY);
  const user = await SecureStore.getItemAsync("fm_user_id");
  if (!key || !user) return;
  try {
    await activate(key, user);
  } catch {
    /* offline or revoked — scanAccess() decides with the cached token */
  }
}

export class ScanApiError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
  }
}

export async function escalate(req: EscalationRequest, imageBase64: string): Promise<{ result: CloudResponse; model: string }> {
  const token = await getToken();
  const res = await fetch(`${await apiUrl()}/v1/scan/extract`, {
    method: "POST",
    headers: { authorization: `Bearer ${token ?? ""}`, "content-type": "application/json" },
    body: JSON.stringify({ request: req, image: { mediaType: "image/jpeg", data: imageBase64 } }),
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new ScanApiError(res.status, body.error ?? "scan_failed");
  }
  return (await res.json()) as { result: CloudResponse; model: string };
}
