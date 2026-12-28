import { test } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mcpController, mcpRequest } from "../src/main/mcp.ts";
import { Vault, profileId } from "../src/main/vault.ts";
import type { Settings } from "../src/shared/types.ts";

const settings = {
  origin: "https://plane.serguialescloud.dev",
  workspace: "personal",
  profile: "test",
} as Settings;
const linked = { settings, account: "synthetic" };
const endpoint = "https://mcp-plane.serguialescloud.dev/mcp";
const scope = `${profileId(settings)}:${linked.account}`;
const id = "CF-Access-Client-Id",
  secret = "CF-Access-Client-Secret";
const pair = { [id]: "id-synthetic", [secret]: 'synthetic-01:A,=+/_"' };
const token = JSON.stringify(pair);
const init = {
  protocolVersion: "2025-06-18",
  capabilities: { tools: {} },
  serverInfo: { name: "lab", version: "1.0" },
};
const tools = [{ name: "list_projects", inputSchema: { type: "object" } }];
const reply = (id: number, result: unknown) =>
  Response.json({ jsonrpc: "2.0", id, result });
function success(index: number) {
  return [
    () => reply(1, init),
    () => new Response(null, { status: 202 }),
    () => reply(2, { tools }),
  ][index % 3]();
}
function scenario(network: typeof fetch) {
  const store = new Vault(":memory:", randomBytes(32));
  return mcpController(store, () => linked, network);
}

test("MCP: solo dos claves, sin duplicados ni inyección en cabeceras o destino", async () => {
  let calls = 0;
  const run = scenario(async () => success(calls++));
  for (const raw of [
    "",
    "not json",
    "{}",
    "null",
    token + "\n",
    `[${token}]`,
    `{"${id}":"other",${token.slice(1)}`,
    `{"\\u0043F-Access-Client-Id":"other",${token.slice(1)}`,
    ...[
      { [id]: "test" },
      { ...pair, url: "https://invalid.test" },
      { ...pair, [id]: false },
      { ...pair, [secret]: [] },
      { ...pair, [secret]: "  " },
      { ...pair, [id]: "a\rb" },
      { ...pair, [secret]: "a\nb" },
      { ...pair, [secret]: "a\x00b" },
    ].map((s) => JSON.stringify(s)),
  ]) {
    assert.deepEqual(await run({ action: "save", scope, token: raw }), {
      error: "format",
    });
  }
  for (const extra of [
    { url: endpoint },
    { action: "tools/call" },
    { headers: {} },
    { token: "a".repeat(16385) },
  ])
    assert(!mcpRequest.safeParse({ action: "test", scope, ...extra }).success);
  assert.equal(calls, 0);
});

test("MCP: negociación HTTPS, sin cookies, redirecciones ni operaciones de escritura", async () => {
  const calls: [unknown, RequestInit][] = [];
  const run = scenario(async (url, init = {}) => {
    calls.push([url, init]);
    return success(calls.length - 1);
  });
  assert.deepEqual(await run({ action: "test", scope, token }), {
    saved: false,
  });
  assert.equal(calls.length, 3);
  for (const [index, [url, req]] of calls.entries()) {
    assert.equal(url, endpoint);
    assert.equal(req.method, "POST");
    assert.equal(req.redirect, "manual");
    assert.equal(req.credentials, "omit");
    assert.equal(req.cache, "no-store");
    assert(req.signal);
    assert.deepEqual(req.headers, {
      ...pair,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(index ? { "MCP-Protocol-Version": init.protocolVersion } : {}),
    });
    const body = JSON.parse(String(req.body));
    assert.equal(body.jsonrpc, "2.0");
    assert.equal(
      body.method,
      ["initialize", "notifications/initialized", "tools/list"][index],
    );
    assert.equal(body.id, [1, undefined, 2][index]);
    assert(!JSON.stringify(body).includes("synthetic"));
  }
  assert.deepEqual(await run({ action: "status" }), {
    endpoint,
    scope,
    saved: false,
  });
});

test("MCP: errores controlados en cualquier fase, sin devolver trazas ni datos remotos", async () => {
  const cases: [number, () => Response, string][] = [
    [0, () => Response.redirect("https://other.invalid", 307), "access"],
    [0, () => new Response(token, { status: 401 }), "access"],
    [1, () => new Response(token, { status: 403 }), "access"],
    [
      0,
      () => Response.json({ error: "identity_not_linked" }, { status: 403 }),
      "identity",
    ],
    [
      2,
      () => Response.json({ error: "permission_denied" }, { status: 403 }),
      "permission",
    ],
    [
      0,
      () => {
        throw Error(token);
      },
      "network",
    ],
    [1, () => new Response(null, { status: 503 }), "network"],
    [
      0,
      () =>
        new Response("<html>login</html>", {
          headers: { "Content-Type": "text/html" },
        }),
      "protocol",
    ],
    [0, () => reply(1, { ...init, protocolVersion: "unknown" }), "protocol"],
    [0, () => reply(1, { ...init, capabilities: {} }), "protocol"],
    [
      0,
      () =>
        Response.json(
          { jsonrpc: "2.0", id: 1, result: init },
          { headers: { "Mcp-Session-Id": "session" } },
        ),
      "protocol",
    ],
    [1, () => reply(1, init), "protocol"],
    [2, () => reply(1, { tools }), "protocol"],
    [2, () => reply(2, { tools: [{}] }), "protocol"],
    [2, () => reply(2, { tools: [] }), "permission"],
    [
      2,
      () =>
        Response.json({
          jsonrpc: "2.0",
          id: 2,
          error: { code: -32603, message: token },
        }),
      "protocol",
    ],
    [2, () => reply(2, { tools, huge: "a".repeat(1024 * 1024) }), "protocol"],
  ];
  for (const [step, response, error] of cases) {
    let calls = 0;
    const run = scenario(async () =>
      calls++ === step ? response() : success(calls - 1),
    );
    assert.deepEqual(await run({ action: "save", scope, token }), { error });
    assert.equal(calls, step + 1);
    assert.equal((await run({ action: "status" })).saved, false);
  }
});

test("MCP: persistencia cifrada y sustitución atómica; perfiles, cuentas y espacios aislados", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "desktop-mcp-"));
  const file = join(dir, "local.sqlite"),
    key = randomBytes(32);
  let store = new Vault(file, key);
  t.after(() => {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  });
  let context: { settings: Settings; account?: string } = linked;
  const calls: string[] = [];
  const start = () =>
    mcpController(
      store,
      () => context,
      async (_, options) => {
        const value = new Headers(options?.headers).get(secret)!;
        if (value === "denied") return new Response(null, { status: 403 });
        calls.push(value);
        return success(calls.length - 1);
      },
    );
  let run = start();
  assert.deepEqual(await run({ action: "save", scope, token }), {
    saved: true,
  });
  for (const name of readdirSync(dir))
    assert(!readFileSync(join(dir, name)).includes("synthetic-01"));
  store.close();
  store = new Vault(file, key);
  run = start();
  assert.deepEqual(await run({ action: "status" }), {
    scope,
    endpoint,
    saved: true,
  });
  assert.deepEqual(
    await run({
      action: "replace",
      scope,
      token: JSON.stringify({ ...pair, [secret]: "denied" }),
    }),
    { error: "access" },
  );
  assert.deepEqual(await run({ action: "test", scope }), { saved: true });
  assert.equal(calls.at(-1), pair[secret]);
  for (context of [
    { settings },
    { settings, account: "other" },
    { ...linked, settings: { ...settings, profile: "else" } },
    { ...linked, settings: { ...settings, workspace: "other" } },
    { ...linked, settings: { ...settings, origin: "https://bad.invalid" } },
  ]) {
    assert(!(await run({ action: "status" })).saved);
    assert.equal((await run({ action: "test", scope })).error, "profile");
    assert.equal((await run({ action: "delete", scope })).error, "profile");
  }
  assert.equal(calls.length, 6);
  context = linked;
  const second = JSON.stringify({ ...pair, [secret]: "second" });
  const write = t.mock.method(store, "put", () => {
    throw Error(token);
  });
  assert.deepEqual(await run({ action: "replace", scope, token: second }), {
    error: "storage",
  });
  write.mock.restore();
  assert.deepEqual(await run({ action: "test", scope }), { saved: true });
  assert.equal(calls.at(-1), pair[secret]);
  assert.deepEqual(await run({ action: "replace", scope, token: second }), {
    saved: true,
  });
  assert.deepEqual(await run({ action: "test", scope }), { saved: true });
  assert.equal(calls.at(-1), "second");
  assert.deepEqual(await run({ action: "delete", scope }), { saved: false });
  store.close();
  store = new Vault(file, key);
  run = start();
  assert.equal((await run({ action: "status" })).saved, false);
});

test("MCP: cambio de perfil o eliminación concurrente durante la prueba", async () => {
  let context = linked;
  let calls = 0;
  const run = mcpController(
    new Vault(":memory:", randomBytes(32)),
    () => context,
    async () => success(calls++),
  );
  const saving = run({ action: "save", scope, token });
  assert.deepEqual(await run({ action: "delete", scope }), { error: "busy" });
  context = { ...linked, account: "other" };
  assert.deepEqual(await saving, { error: "profile" });
  assert.equal(calls, 1);
  context = linked;
  assert.equal((await run({ action: "status" })).saved, false);
});
