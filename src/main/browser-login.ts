import { createLocalJWKSet, jwtVerify } from "jose";
import nacl from "tweetnacl";
import { setTimeout as delay } from "node:timers/promises";
import { accessOrigin, httpsUrl } from "./shell-policy.ts";

export const desktopOrigin = "https://plane.serguialescloud.dev";
const issuer = new URL(accessOrigin);
const transfer = "https://login.cloudflareaccess.org/transfer/";

// Only the desktop's configured Access login may initiate an external sign-in.
export function browserLoginTarget(
  origin: string,
  source: string,
  destination: string,
) {
  const from = httpsUrl(source),
    to = httpsUrl(destination);
  return (
    origin === desktopOrigin &&
    from?.origin === accessOrigin &&
    from.pathname ===
      `/cdn-cgi/access/login/${new URL(desktopOrigin).hostname}` &&
    to?.origin === "https://dash.cloudflare.com" &&
    to.pathname === "/oauth2/auth"
  );
}

async function get(
  url: string,
  signal: AbortSignal,
  options: RequestInit = {},
) {
  return fetch(url, {
    ...options,
    signal: AbortSignal.any([signal, AbortSignal.timeout(60000)]),
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  });
}
export async function discoverAccess(signal: AbortSignal) {
  const [metadata, certs] = await Promise.all([
    get(desktopOrigin, signal, {
      method: "HEAD",
      headers: { "cf-access-metadata-request": "true" },
    }),
    get(accessOrigin + "/cdn-cgi/access/certs", signal),
  ]);
  if (!metadata.ok || !certs.ok) throw Error("Access metadata unavailable");
  const keys = createLocalJWKSet(await certs.json());
  const { payload } = await jwtVerify(
    metadata.headers.get("cf-access-metadata") ?? "",
    keys,
    { algorithms: ["RS256"], maxTokenAge: "24h", clockTolerance: 60 },
  );
  if (
    payload.type !== "match" ||
    payload.hostname !== new URL(desktopOrigin).hostname ||
    payload.auth_domain !== issuer.hostname ||
    typeof payload.aud !== "string" ||
    !/^([a-f0-9]{64})$/i.test(payload.aud)
  )
    throw Error("Unexpected Access application");
  return { keys, aud: payload.aud };
}
function encode(bytes: Uint8Array) {
  return Buffer.from(bytes)
    .toString("base64")
    .replaceAll("+", "-")
    .replaceAll("/", "_");
}
// Cloudflare Access native-client transfer, compatible with cloudflared access login.
// The browser gets only a one-use public key. The private key never leaves this process.
export async function browserLogin(
  open: (url: string) => Promise<void>,
  cancel: AbortSignal,
) {
  const signal = AbortSignal.any([cancel, AbortSignal.timeout(300000)]);
  const { keys, aud } = await discoverAccess(signal);
  const pair = nacl.box.keyPair();
  try {
    const token = encode(pair.publicKey);
    const back = new URL(desktopOrigin);
    back.searchParams.set("aud", aud);
    back.searchParams.set("token", token);
    const start = new URL("/cdn-cgi/access/cli", desktopOrigin);
    start.search = new URLSearchParams({
      aud,
      token,
      redirect_url: back.href,
      send_org_token: "true",
      edge_token_transfer: "true",
      close_interstitial: "true",
    }).toString();
    signal.throwIfAborted();
    await open(start.href);
    while (!signal.aborted) {
      const response = await get(transfer + token, signal);
      if ([202, 204, 404].includes(response.status)) {
        await response.body?.cancel();
        await delay(1500, undefined, { signal });
        continue;
      }
      if (response.status !== 200) throw Error("Access transfer failed");
      const key = Buffer.from(
        response.headers.get("service-public-key") ?? "",
        "base64url",
      );
      const data = Buffer.from(await response.text(), "base64");
      if (key.length !== 32 || data.length < 40 || data.length > 65536)
        throw Error("Invalid transfer");
      const clear = nacl.box.open(
        data.subarray(24),
        data.subarray(0, 24),
        key,
        pair.secretKey,
      );
      if (!clear) throw Error("Unexpected response");
      let value: unknown;
      try {
        value = JSON.parse(new TextDecoder().decode(clear)).app_token;
      } finally {
        clear.fill(0);
      }
      if (typeof value !== "string") throw Error("Missing app authorization");
      const { payload } = await jwtVerify(value, keys, {
        algorithms: ["RS256"],
        issuer: accessOrigin,
        audience: aud,
        requiredClaims: ["exp", "iat", "sub"],
      });
      if (
        payload.type !== "app" ||
        !payload.exp ||
        payload.iat! > Date.now() / 1000 + 60
      )
        throw Error("Invalid app authorization");
      signal.throwIfAborted();
      return {
        url: desktopOrigin,
        name: "CF_Authorization",
        value,
        httpOnly: true,
        secure: true,
        path: "/",
        sameSite: "lax" as const,
        expirationDate: payload.exp,
      };
    }
    throw Error("Login expired");
  } finally {
    pair.secretKey.fill(0);
  }
}
