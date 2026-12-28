// Linux, tras npm run build. Render real y controlador local; sin Electron ni red.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import chromiumBinary from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import { Vault } from "../src/main/vault.ts";
import { mcpController, mcpRequest } from "../src/main/mcp.ts";

const browser = await chromium.launch({
  executablePath: await chromiumBinary.executablePath(),
  args: chromiumBinary.args,
  headless: true,
});
const dir = mkdtempSync(join(tmpdir(), "mcp-ui-"));
const key = randomBytes(32);
const db = join(dir, "local.sqlite");
const settings = {
  origin: "https://plane.serguialescloud.dev",
  workspace: "personal",
  profile: "Laboratorio",
  theme: "dark",
  defaultProject: "Personal",
  keys: {
    capture: "Alt+Space",
    voice: "Ctrl+Alt+V",
    main: "Ctrl+Alt+P",
    search: "Ctrl+Alt+F",
    screen: "Ctrl+Alt+S",
    clip: "Ctrl+Alt+B",
  },
  model: "base",
  device: "",
  vocab: "",
  silence: 0,
};
let vault = new Vault(db, key);
const received = [];
const run = mcpController(
  {
    get: (...args) => vault.get(...args),
    put: (...args) => vault.put(...args),
    remove: (...args) => vault.remove(...args),
  },
  () => ({ settings, account: "lab" }),
  async (_, req) => {
    const credential = req.headers["CF-Access-Client-Secret"];
    received.push(credential);
    if (credential === "rejected")
      return Response.json({ error: "identity_not_linked" }, { status: 403 });
    const { id, method } = JSON.parse(req.body);
    if (method === "notifications/initialized")
      return new Response(null, { status: 202 });
    const result =
      method === "initialize"
        ? {
            protocolVersion: "2025-11-25",
            serverInfo: { name: "lab", version: "1" },
            capabilities: { tools: {} },
          }
        : { tools: [{ name: "get_task", inputSchema: { type: "object" } }] };
    return Response.json({ jsonrpc: "2.0", id, result });
  },
);
try {
  const page = await browser.newPage({
    viewport: { width: 760, height: 672 },
    locale: "es-ES",
  });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("**/*", (route) => {
    const u = new URL(route.request().url());
    if (
      u.origin !== "https://ui.invalid" ||
      !/^\/(index.html|assets\/[\w.-]+)$/.test(u.pathname)
    )
      return route.abort();
    return route.fulfill({ path: join("dist", u.pathname) });
  });
  await page.exposeFunction("mcpTest", (raw) => run(mcpRequest.parse(raw)));
  await page.addInitScript((settings) => {
    const project = {
      id: "p",
      name: "Personal",
      identifier: "PER",
      states: [],
      labels: [],
      members: [],
      modules: [],
    };
    window.plane = {
      mcp: (request) => window.mcpTest(request),
      snapshot: async () => ({
        settings,
        user: { id: "lab", name: "Perfil de prueba" },
        connected: true,
        rows: [],
        catalog: { Personal: project },
        errors: [],
        readyModels: [],
      }),
      listen: (fn) => {
        window.trigger = fn;
      },
      compact: async () => {},
      cancelVoice: async () => {},
      save: async () => {},
      close: async () => {},
      open: async () => {
        window.opened = true;
      },
      submit: async (d) => {
        window.project = d.project;
        return "synthetic";
      },
    };
  }, settings);
  const button = (name) => page.getByRole("button", { name, exact: true });
  const field = page.getByLabel("Token de Cloudflare Access");
  const panel = async () => {
    await button("Ajustes").click();
    await button("Integraciones").click();
    await page.getByText("https://mcp-plane.serguialescloud.dev/mcp").waitFor();
    assert.equal(await field.getAttribute("type"), "password");
    assert.equal(await field.inputValue(), "");
    assert.equal(await page.locator(".mcp input").count(), 1);
  };
  const paste = async (secret) => {
    const raw = JSON.stringify({
      "CF-Access-Client-Id": "desktop-lab",
      "CF-Access-Client-Secret": secret,
    });
    await field.focus();
    // Synthetic clipboard only. Do not access the host clipboard.
    await field.evaluate((el, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      if (
        el.dispatchEvent(
          new ClipboardEvent("paste", {
            clipboardData: data,
            bubbles: true,
            cancelable: true,
          }),
        )
      ) {
        el.select();
        document.execCommand("insertText", false, text);
      }
    }, raw);
  };
  await page.goto("https://ui.invalid/index.html");
  await button("Abrir Plane").click();
  await page.waitForFunction(() => window.opened);
  await panel();
  await page.getByText("Sin configurar").waitFor();
  assert.equal(received.length, 0);
  await paste("synthetic-first");
  await button("Probar conexión").click();
  await page.getByText("Conexión MCP verificada.").waitFor();
  await button("Guardar").click();
  await page.getByText(/Token guardado en este perfil/).waitFor();
  assert.equal(await field.inputValue(), "");
  assert.equal(received.length, 6);
  vault.close();
  vault = new Vault(db, key);
  await page.reload();
  await panel();
  await page.getByText(/Conexión sin comprobar/).waitFor();
  await button("Probar conexión").click();
  await page.getByText("Conexión MCP verificada.").waitFor();
  assert.equal(received.at(-1), "synthetic-first");
  await paste("rejected");
  await button("Sustituir").click();
  await page.getByText(/no ha vinculado/).waitFor();
  await paste("synthetic-second");
  await button("Sustituir").click();
  await page.getByText(/Token guardado en este perfil/).waitFor();
  assert.equal(await field.inputValue(), "");
  await page.setViewportSize({ width: 430, height: 620 });
  await page.evaluate(() => (document.documentElement.dataset.theme = "light"));
  assert(
    await page
      .locator(".settings")
      .evaluate((el) => el.scrollWidth === el.clientWidth),
  );
  await button("Probar conexión").click();
  await page.getByText("Conexión MCP verificada.").waitFor();
  assert.equal(received.at(-1), "synthetic-second");
  await button("Eliminar").click();
  const modal = page.getByRole("dialog");
  await modal.getByText(/No se revocará/).waitFor();
  await modal.getByRole("button", { name: "Eliminar" }).click();
  await page.getByText("Copia local eliminada.").waitFor();
  assert(await button("Probar conexión").isDisabled());
  assert.equal((await run({ action: "status" })).saved, false);
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  await page.evaluate(() => window.trigger({ action: "capture" }));
  await page.locator("#title").fill("Borrador de prueba");
  await page.keyboard.press("Enter");
  await page.locator(".segments").waitFor();
  await page.keyboard.press("Alt+1");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.project === "Personal");
  assert.equal(received.length, 16);
  assert.deepEqual(errors, []);
  console.log(
    "OK: render claro/oscuro, apertura y captura sin MCP, pegado, prueba, guardado, reapertura de SQLite, sustitución y eliminación confirmada.",
  );
} finally {
  vault.close();
  rmSync(dir, { recursive: true, force: true });
  await browser.close();
}
