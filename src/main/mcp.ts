import { validateHeaderValue } from "node:http";
import { z } from "zod";
import type { McpResult, McpRequest, Settings } from "../shared/types.ts";
import { profileId, type Vault } from "./vault.ts";

// Neither the renderer nor the service token can select a target or RPC method.
const endpoint = "https://mcp-plane.serguialescloud.dev/mcp";
const versions = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
const slot = "mcp:access";
const line = z.string().max(16384);
export const mcpRequest = z.union([
  z.strictObject({ action: z.literal("status") }),
  z.strictObject({ action: z.literal("delete"), scope: z.string() }),
  z.strictObject({
    action: z.literal("test"),
    scope: z.string(),
    token: line.optional(),
  }),
  z.strictObject({
    action: z.enum(["save", "replace"]),
    scope: z.string(),
    token: line,
  }),
]);
const pair = z.strictObject({
  "CF-Access-Client-Id": z.string(),
  "CF-Access-Client-Secret": z.string(),
});
type Pair = z.infer<typeof pair>;
function parseToken(raw: string): Pair | undefined {
  try {
    if (/[\r\n\u2028\u2029]/.test(raw)) return;
    const data = pair.parse(JSON.parse(raw));
    // JSON.parse collapses duplicate keys. Exactly two property separators
    // must exist outside quoted strings, including for escaped key names.
    if (raw.replace(/"(?:[^"\\]|\\.)*"/g, "").split(":").length !== 3) return;
    for (const [key, value] of Object.entries(data)) {
      if (!value.trim()) return;
      validateHeaderValue(key, value);
    }
    return data;
  } catch {
    // Parser and HTTP errors may contain the input. Never propagate them.
    return;
  }
}

const initResult = z.object({
  protocolVersion: z.enum(versions),
  capabilities: z.object({ tools: z.object({}) }),
  serverInfo: z.object({ name: z.string().min(1), version: z.string().min(1) }),
});
const listResult = z.object({
  tools: z.array(
    z.object({
      name: z.string().min(1),
      inputSchema: z.object({ type: z.literal("object") }),
    }),
  ),
  nextCursor: z.string().optional(),
});
async function readJson(response: Response) {
  if (
    !response.body ||
    !/^application\/json(?:\s*;|$)/i.test(
      response.headers.get("content-type") ?? "",
    )
  )
    return;
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > 1024 * 1024) return;
      chunks.push(value);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString()) as unknown;
    } catch {
      return;
    }
  } finally {
    reader.releaseLock();
  }
}

class Failure extends Error {
  constructor(readonly code: NonNullable<McpResult["error"]>) {
    super();
  }
}
async function probe(
  token: Pair,
  network: typeof fetch,
  active: () => boolean,
) {
  const signal = AbortSignal.timeout(15000);
  async function post(message: object, version?: string) {
    if (!active()) throw new Failure("profile");
    const response = await network(endpoint, {
      method: "POST",
      redirect: "manual",
      credentials: "omit",
      cache: "no-store",
      signal,
      headers: {
        ...token,
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        ...(version ? { "MCP-Protocol-Version": version } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    });
    try {
      const { status } = response;
      if (status === 403) {
        const body = (await readJson(response)) as
          { error?: unknown } | undefined;
        if (body?.error === "identity_not_linked")
          throw new Failure("identity");
        if (body?.error === "permission_denied")
          throw new Failure("permission");
      }
      if (status === 401 || status === 403 || (status >= 300 && status < 400))
        throw new Failure("access");
      if (status >= 500 || status === 429 || status === 408)
        throw new Failure("network");
      if (response.headers.has("mcp-session-id")) throw new Failure("protocol");
      if (!("id" in message)) {
        if (
          status !== 202 ||
          /text\/html/i.test(response.headers.get("content-type") ?? "")
        )
          throw new Failure("protocol");
        return;
      }
      if (status !== 200) throw new Failure("protocol");
      const reply = z
        .strictObject({
          jsonrpc: z.literal("2.0"),
          id: z.number(),
          result: z.object({}).passthrough(),
        })
        .safeParse(await readJson(response));
      if (!reply.success || reply.data.id !== message.id)
        throw new Failure("protocol");
      return reply.data.result;
    } finally {
      void response.body?.cancel().catch(() => {});
    }
  }
  const init = initResult.safeParse(
    await post({
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: versions[0],
        capabilities: {},
        clientInfo: { name: "plane-desktop", version: "1" },
      },
    }),
  );
  if (!init.success) throw new Failure("protocol");
  const version = init.data.protocolVersion;
  await post({ method: "notifications/initialized" }, version);
  const list = listResult.safeParse(
    await post({ id: 2, method: "tools/list", params: {} }, version),
  );
  if (!list.success) throw new Failure("protocol");
  if (!list.data.tools.length) throw new Failure("permission");
}

type Context = { settings: Settings; account?: string };
export function mcpController(
  store: Vault,
  current: () => Context,
  network: typeof fetch = fetch,
) {
  let pending: Promise<void> | undefined;
  function binding() {
    const { settings, account } = current();
    if (
      settings.origin !== "https://plane.serguialescloud.dev" ||
      settings.workspace !== "personal"
    )
      return;
    return {
      endpoint,
      scope: account ? `${profileId(settings)}:${account}` : undefined,
    };
  }
  return async (request: McpRequest): Promise<McpResult> => {
    if (pending) {
      if (request.action !== "status") return { error: "busy" };
      await pending;
    }
    const target = binding();
    const scope = target?.scope;
    if (!scope || (request.action !== "status" && scope !== request.scope))
      return { ...target, error: "profile" };
    const active = () => binding()?.scope === scope;
    try {
      const previous = pair.optional().parse(store.get(scope, slot));
      if (request.action === "status") return { ...target, saved: !!previous };
      if (request.action === "delete") {
        store.remove(scope, slot);
        return { saved: false };
      }
      if (
        (request.action === "save" && previous) ||
        (request.action === "replace" && !previous)
      )
        return { error: "profile" };
      const token =
        request.token === undefined ? previous : parseToken(request.token);
      if (!token) return { error: "format" };
      const check = probe(token, network, active);
      pending = check.catch(() => {});
      try {
        await check;
      } catch (e) {
        return { error: e instanceof Failure ? e.code : "network" };
      } finally {
        pending = undefined;
      }
      if (!active()) return { error: "profile" };
      if (request.action !== "test") store.put(scope, slot, token);
      return { saved: request.action !== "test" || !!previous };
    } catch {
      return { error: "storage" };
    }
  };
}
