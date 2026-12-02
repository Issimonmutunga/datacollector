import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify, type KeyObject } from "node:crypto";
import type { EntitlementClaims } from "@fastmapper/core";

/**
 * Ed25519-signed entitlement tokens (compact `header.payload.signature`,
 * base64url, JWS EdDSA layout). Asymmetric so the public key can later be
 * shipped to devices for offline verification.
 */

const b64url = (buf: Buffer | string) => Buffer.from(buf).toString("base64url");

export class TokenSigner {
  private constructor(
    private readonly privateKey: KeyObject,
    readonly publicKey: KeyObject,
  ) {}

  /** PEM from env (FASTMAPPER_SIGNING_KEY) or an ephemeral dev key. */
  static fromEnv(pem = process.env.FASTMAPPER_SIGNING_KEY): TokenSigner {
    if (pem) {
      const priv = createPrivateKey(pem.replace(/\\n/g, "\n"));
      return new TokenSigner(priv, createPublicKey(priv));
    }
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    return new TokenSigner(privateKey, publicKey);
  }

  sign(claims: EntitlementClaims): string {
    const header = b64url(JSON.stringify({ alg: "EdDSA", typ: "JWT" }));
    const payload = b64url(JSON.stringify(claims));
    const sig = sign(null, Buffer.from(`${header}.${payload}`), this.privateKey);
    return `${header}.${payload}.${b64url(sig)}`;
  }

  /** Returns claims if the signature is valid and the token is unexpired (no grace server-side). */
  verify(token: string, nowSeconds = Math.floor(Date.now() / 1000)): EntitlementClaims | null {
    const [h, p, s] = token.split(".");
    if (!h || !p || !s) return null;
    const ok = verify(null, Buffer.from(`${h}.${p}`), this.publicKey, Buffer.from(s, "base64url"));
    if (!ok) return null;
    try {
      const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8")) as EntitlementClaims;
      return claims.exp >= nowSeconds ? claims : null;
    } catch {
      return null;
    }
  }

  publicKeyPem(): string {
    return this.publicKey.export({ type: "spki", format: "pem" }).toString();
  }
}
