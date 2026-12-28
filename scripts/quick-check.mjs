import assert from "node:assert/strict";
import c from "@sparticuz/chromium";
import { chromium } from "playwright-core";
import { readFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
const b = await chromium.launch({
  executablePath: await c.executablePath(),
  args: [...c.args, "--no-proxy-server"],
  headless: true,
});
try {
  const p = await b.newPage({
    viewport: { width: 760, height: 212 },
    locale: "es-ES",
  });
  await mkdir("docs/screenshots", { recursive: true });
  p.setDefaultTimeout(5000);
  await p.route("**/*", async (r) => {
    let u = new URL(r.request().url());
    if (
      u.origin !== "https://ui.invalid" ||
      !/^\/(index.html|assets\/[\w.-]+)$/.test(u.pathname)
    )
      return r.abort();
    return r.fulfill({ path: join("dist", u.pathname) });
  });
  await p.addInitScript(() => {
    const project = (id, name) => ({
      id,
      name,
      identifier: id,
      states: [
        { id: "e", name: "Entrada" },
        { id: "a", name: "En curso" },
      ],
      defaultState: "e",
      members: [],
      modules: [{ id: "m", name: "Laboratorio" }],
      labels: [{ id: "l", name: "Desarrollo" }],
    });
    const sample = {
      title: "Revisar el prototipo del viernes",
      description: "Probar la navegación con teclado",
      project: "Personal",
      priority: "high",
      state: "e",
      labels: ["l"],
    };
    const s = {
      settings: {
        origin: "https://plane.serguialescloud.dev",
        workspace: "personal",
        profile: "Laboratorio",
        defaultProject: "Personal",
        theme: "light",
        tray: true,
        keys: {
          capture: "Alt+Space",
          voice: "Ctrl+Alt+V",
          screen: "Ctrl+Alt+S",
          main: "Ctrl+Alt+P",
          search: "Ctrl+Alt+F",
          clip: "Ctrl+Alt+B",
        },
        device: "",
        model: "base",
        vocab: "Plane",
        silence: 0,
      },
      user: { id: "u", name: "Perfil de prueba" },
      connected: true,
      updated: Date.now(),
      catalog: {
        Personal: project("PER", "Personal"),
        UPANGO: project("UPG", "UPANGO"),
      },
      errors: [],
      readyModels: ["base"],
      draft: sample,
      rows: [
        {
          id: "q",
          draft: { ...sample, title: "Preparar la sesión de diseño" },
          status: "pending",
          created: Date.now(),
        },
      ],
    };
    window.sent = [];
    window.closedCount = 0;
    window.plane = {
      compact: async (small) => (window.small = small),
      snapshot: async () => structuredClone(s),
      listen: (f) => (window.trigger = f),
      save: async (d) => (s.draft = d),
      search: async () => [
        {
          id: "1",
          key: "PER-12",
          title: "Probar el formulario con teclado",
          project: "Personal",
        },
      ],
      cancelVoice: async () => {},
      voice: async () => "",
      close: async () => window.closedCount++,
      submit: async (d) => {
        window.sent.push(d.project);
        s.draft = null;
        return "ok";
      },
    };
  });
  await p.goto("https://ui.invalid/index.html");
  await p.locator("#title").waitFor();
  const title = p.locator("#title"),
    press = (k) => p.keyboard.press(k),
    sent = () => p.evaluate(() => window.sent),
    selection = p.locator(".segments button[aria-pressed=true]");
  assert(
    await p.evaluate(
      () => document.activeElement?.id === "title" && window.small,
    ),
  );
  await title.fill("Revisar el prototipo del viernes");
  await p.screenshot({ path: "docs/screenshots/quick.png" });
  await press("Enter");
  await p.locator(".segments").waitFor();
  await p.setViewportSize({ width: 760, height: 672 });
  await press("Enter");
  await press("Enter");
  assert.equal(await selection.count(), 0);
  assert(await p.getByText("Crear tarea", { exact: true }).isDisabled());
  assert.deepEqual(await sent(), []);
  await press("Alt+2");
  await p.locator(".segments button[aria-pressed=true]").waitFor();
  assert.match(await selection.innerText(), /UPANGO/);
  await p.screenshot({
    path: "docs/screenshots/quick-expanded.png",
    animations: "disabled",
  });
  await press("Enter");
  await p.waitForFunction(() => window.closedCount === 1);
  assert.deepEqual(await sent(), ["UPANGO"]);
  const reopen = async () => {
    await p.evaluate(() => window.trigger({ action: "capture" }));
    await p.waitForFunction(
      () =>
        document.activeElement?.id === "title" &&
        !document.querySelector(".segments"),
    );
  };
  await reopen();
  await title.fill("Otra prueba");
  await press("Enter");
  await press("ArrowDown");
  assert.match(await selection.innerText(), /Personal/);
  await press("ArrowRight");
  assert.match(await selection.innerText(), /UPANGO/);
  await press("Escape");
  await p.waitForFunction(() => window.closedCount === 2);
  await reopen();
  assert.equal(await title.inputValue(), "Otra prueba");
  await press("Enter");
  await press("Enter");
  assert.equal(await selection.count(), 0);
  assert.deepEqual(await sent(), ["UPANGO"]);
  await p.locator(".segments button").last().click();
  assert.match(await selection.innerText(), /UPANGO/);
  await press("Alt+1");
  await press("Enter");
  await p.waitForFunction(() => window.closedCount === 3);
  assert.deepEqual(await sent(), ["UPANGO", "Personal"]);
  console.log(
    "OK: foco, borrador, doble Enter, Alt+2, flechas, cancelación, ratón y Alt+1",
  );
} finally {
  await b.close();
}
