/** Offline smoke test: boots the app in-process (no network, fake Claude client). */
import { createApp } from "../src/app";
import { Store } from "../src/store";
import { TokenSigner } from "../src/tokens";
import { ClaudeVisionProvider } from "../src/vision/claude";

const store = new Store(":memory:");
const { apiKey } = store.createOrg({ name: "Smoke", scanEnabled: true, licensedUntil: 4e9, monthlyAllowance: 5, overageLimit: 0 });
const app = createApp({ store, signer: TokenSigner.fromEnv(""), vision: new ClaudeVisionProvider({ client: {} as never }) });
console.log("health", await (await app.request("/health")).text());
const res = await app.request("/v1/auth/token", { method: "POST", headers: { authorization: `Bearer ${apiKey}` }, body: JSON.stringify({ userId: "u1" }) });
const t = (await res.json()) as { claims: { features: string[] } };
console.log("token features", t.claims.features);
