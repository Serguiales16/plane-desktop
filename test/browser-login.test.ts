import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, exportJWK, SignJWT } from "jose";
import nacl from "tweetnacl";
import {
  browserLogin,
  browserLoginTarget,
  desktopOrigin,
} from "../src/main/browser-login.ts";
import { accessOrigin } from "../src/main/shell-policy.ts";
const aud = "a".repeat(64);
const keys = await generateKeyPair("RS256");
async function sign(claims: Record<string, unknown>) {
  return new SignJWT(claims)
    .setIssuedAt()
    .setExpirationTime("5m")
    .setProtectedHeader({ alg: "RS256", kid: "demo" })
    .sign(keys.privateKey);
}
async function mock(t: TestContext, other = false) {
  const metadata = await sign({
    type: "match",
    aud,
    hostname: new URL(desktopOrigin).hostname,
    auth_domain: new URL(accessOrigin).hostname,
  });
  const grant = await sign({
    iss: accessOrigin,
    aud: [other ? "unrelated" : aud],
    type: "app",
    sub: "test",
  });
  let pub = "";
  const open = async (raw: string) => {
    const u = new URL(raw);
    assert.equal(u.origin, desktopOrigin);
    assert.equal(u.pathname, "/cdn-cgi/access/cli");
    assert.equal(u.searchParams.get("aud"), aud);
    assert.equal(
      new URL(u.searchParams.get("redirect_url")!).origin,
      desktopOrigin,
    );
    pub = u.searchParams.get("token")!;
    assert.equal(Buffer.from(pub, "base64url").length, 32);
  };
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(opts.redirect, "error");
    assert.equal(opts.credentials, "omit");
    if (url === desktopOrigin)
      return new Response(null, {
        headers: { "cf-access-metadata": metadata },
      });
    if (url === accessOrigin + "/cdn-cgi/access/certs")
      return Response.json({
        keys: [{ ...(await exportJWK(keys.publicKey)), kid: "demo" }],
      });
    assert.equal(url, "https://login.cloudflareaccess.org/transfer/" + pub);
    const server = nacl.box.keyPair(),
      nonce = nacl.randomBytes(24),
      encoded = Buffer.from(
        JSON.stringify({ app_token: grant, org_token: "unused" }),
      );
    const packet = nacl.box(
      encoded,
      nonce,
      Buffer.from(pub, "base64url"),
      server.secretKey,
    );
    return new Response(Buffer.concat([nonce, packet]).toString("base64"), {
      headers: {
        "service-public-key": Buffer.from(server.publicKey).toString(
          "base64url",
        ),
      },
    });
  });
  return { open, grant };
}
test("Access: solo el botón del equipo y el servidor esperados inician el navegador", () => {
  const page =
      accessOrigin + "/cdn-cgi/access/login/" + new URL(desktopOrigin).hostname,
    link = "https://dash.cloudflare.com/oauth2/auth";
  assert(browserLoginTarget(desktopOrigin, page, link));
  assert(!browserLoginTarget(desktopOrigin, page, link + ".invalid"));
  assert(!browserLoginTarget(desktopOrigin, desktopOrigin, link));
  assert(!browserLoginTarget("https://example.org", page, link));
});
test("Access: retorno cifrado, solo autorización de la aplicación y cookie restringida", async (t) => {
  const { open, grant } = await mock(t);
  const result = await browserLogin(open, new AbortController().signal);
  assert.equal(result.value, grant);
  assert(result.httpOnly && result.secure);
  assert.equal(result.url, desktopOrigin);
  assert.equal(result.name, "CF_Authorization");
});
test("Access: rechaza una sesión firmada para otra aplicación", async (t) => {
  const { open } = await mock(t, true);
  await assert.rejects(browserLogin(open, new AbortController().signal), {
    code: "ERR_JWT_CLAIM_VALIDATION_FAILED",
  });
});
test("Access: cancelar al abrir el navegador impide recibir la sesión", async (t) => {
  const { open } = await mock(t);
  const abort = new AbortController();
  await assert.rejects(
    browserLogin(async (url) => {
      await open(url);
      abort.abort();
    }, abort.signal),
    /expired|abort/i,
  );
});
