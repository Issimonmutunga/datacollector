import { serve } from "@hono/node-server";
import { createApp } from "./app";
import { Store } from "./store";
import { TokenSigner } from "./tokens";
import { ClaudeVisionProvider } from "./vision/claude";

const store = new Store();
const signer = TokenSigner.fromEnv();
if (!process.env.FASTMAPPER_SIGNING_KEY) {
  console.warn("FASTMAPPER_SIGNING_KEY not set — using an ephemeral key; tokens die on restart.");
}
const vision = new ClaudeVisionProvider();
const app = createApp({ store, signer, vision });

const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, (info) => console.log(`fastmapper API on http://localhost:${info.port}`));
