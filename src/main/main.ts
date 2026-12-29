import { profileAction } from "./profile-policy.ts";
import { updateController } from "./update-controller";
import {
  safeStorage,
  app,
  BrowserWindow,
  session,
  Menu,
  Tray,
  globalShortcut,
  dialog,
  ipcMain,
  clipboard,
  powerMonitor,
  screen,
  shell as external,
} from "electron";
import { join, basename, extname } from "node:path";
import { pathToFileURL } from "node:url";
import { readFile, stat } from "node:fs/promises";
import { z } from "zod";
import type {
  Action,
  Settings,
  EventData,
  Snapshot,
  User,
  Catalog,
  Hit,
  FileData,
  Row,
  Draft,
} from "../shared/types";
import { Shell } from "./shell";
import { Plane } from "./plane";
import {remi} from "./remi";
import { Voice } from "./voice";
import { master, Vault, profileId } from "./vault";
import { bindShortcuts } from "./shortcuts";
import { settings, draft } from "./validate";
import { deliver, type Job } from "./queue";
const smoke = process.argv.includes("--smoke");
if (smoke) {
  app.setPath(
    "userData",
    require("node:fs").mkdtempSync(join(app.getPath("temp"), "plane-check-")),
  );
}
const base = app.isPackaged
  ? join(process.resourcesPath, "client")
  : join(app.getAppPath(), "resources");
const icon = join(base, process.platform === "win32" ? "icon.ico" : "icon.png");
const html = join(__dirname, "../dist/index.html"),
  url = pathToFileURL(html).href;
const defaults: Settings = {
  origin: "https://plane.serguialescloud.dev",
  workspace: "personal",
  profile: "Personal",
  defaultProject: "Personal",
  theme: "dark",
  startup: false,
  tray: true,
  keys: {
    capture: "Alt+Space",
    voice: "Ctrl+Alt+V",
    main: "Ctrl+Alt+P",
    search: "Ctrl+Alt+F",
    screen: "Ctrl+Alt+S",
    clip: "Ctrl+Alt+B",
  },
  model: "small",
  device: "",
  vocab: "UPANGO, REMI, Plane, Shopify, Business Central, Elsa, UPCode, DevOps",
  silence: 0,
};
let store: Vault,
  local: BrowserWindow,
  web: Shell,
  tray: Tray,
  voice: Voice,
  config: Settings;
let quitting = false,
  ready = false,
  working = false,
  connected = false,
  errors: string[] = [],
  lastCheck = 0,
  hold = 0,
  active = "",
  configuring = false;
const bindings = new Map<string, string>();
const profile = () => profileId(config);
const user = () => store.get<User>(profile(), "user");
const scope = () => profile() + ":" + (user()?.id ?? "unlinked");
const catalog = () => store.get<Catalog>(scope(), "catalog") ?? {};
const remote = (s: Settings) =>
  session.fromPartition("persist:plane-" + profileId(s));
let current: Plane | undefined;
function client() {
  const ses = remote(config);
  return current ??= new Plane(config, ses.fetch.bind(ses) as typeof fetch);
}
async function linkSession() {
  const p = profile(), api = client();
  const who = await api.connect(user()?.id);
  const cat = await api.catalog();
  if (p !== profile() || current !== api || quitting) throw Error();
  const area = `${p}:${who.id}`;
  store.linkAccount(p, who);
  store.put(area, "catalog", cat);
  store.put(area, "updated", Date.now());
  connected = true;
  lastCheck = Date.now();
  hold = 0;
  errors = errors.filter(x=>!x.startsWith("Inicia sesión"));
  emit({action:"refresh"});
}
async function afterAccess() {
  if (configuring || quitting) throw Error();
  configuring = true;
  try {
    // A background check may already be using the same profile when Access returns.
    if (pendingSync) await pendingSync;
    if (quitting) throw Error();
    await linkSession();
  } finally { configuring = false }
}
const emit = (event: EventData) => {
  if (ready && (event.action === "refresh" || event.action === "progress"))
    web?.profileContents?.send("action", event);
  if (ready && !local.isDestroyed()) local.webContents.send("action", event);
};
let compact = true;
function position(small: boolean, opening = false) {
  compact = small;
  const area = (opening || !local.isVisible() ? screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) : screen.getDisplayMatching(local.getBounds())).workArea;
  const width = Math.min(area.width, 760), height = Math.min(area.height, small ? 212 : 672);
  local.setBounds({ x: area.x + Math.round((area.width-width)/2), y:area.y + Math.round((area.height-height)/2), width, height });
}
function show(e: EventData) {
  if (!ready) return;
  position(e.action === "capture" && compact, true);
  if (local.isMinimized()) local.restore();
  local.show();
  local.focus();
  emit(e);
}
function snapshot(): Snapshot {
  return {
    settings: config,
    captureKey: bindings.get("capture") ?? "",
    linked: !!user(),
    user: user(),
    catalog: catalog(),
    rows: store.rows(scope()),
    draft: store.get(scope(), "draft"),
    readyModels: voice.ready(),
    errors,
    connected,
    updated: store.get(scope(), "updated"),
  };
}
async function clip(): Promise<EventData> {
  for (const item of await clipboard.read())
    if (item.types.includes("image/png")) {
      const blob = await item.getType("image/png");
      if (blob.size > 5242880) throw Error("Imagen demasiado grande");
      return {
        action: "clip",
        file: {
          name: "portapapeles.png",
          data: Buffer.from(await blob.arrayBuffer()).toString("base64"),
          mime: "image/png",
        },
      };
    }
  return {
    action: "clip",
    text: (await clipboard.readText()).slice(0, 100000),
  };
}
async function region() {
  local.hide();
  web.hide();
  const file = await web.screen();
  show(file ? { action: "clip", file } : { action: "capture" });
}
let lastPress = 0;
function fire(a: Action) {
  if (!ready || Date.now() - lastPress < 220) return;
  lastPress = Date.now();
  try {
    if (a === "main") {
      web.toggle();
      return;
    }
    if (a === "screen") {
      void region().catch(() => show({ action: "capture" }));
      return;
    }
    if (a === "clip")
      void clip()
        .then(show)
        .catch(() => show({ action: "capture" }));
    else show({ action: a });
  } catch {
    show({ action: "capture" });
  }
}
function bind(next: Settings) {
  errors = bindShortcuts(next.keys, bindings, globalShortcut, (action) => fire(action as Action));
  menu();
}
function menu() {
  tray.setContextMenu(
    Menu.buildFromTemplate([
      ...[
        ["Nueva tarea", "capture"],
        ["Dictar", "voice"],
        ["Buscar", "search"],
        ["Mis tareas de hoy", "today"],
        ["Pendientes de sincronizar", "queue"],
        ["Seleccionar región", "screen"],
        ["Desde portapapeles", "clip"],
        ["Abrir Plane", "main"],
        ["Ajustes", "settings"],
      ].map(([label, a]) => ({
        label: a === "capture" && bindings.has(a) ? `${label} · ${bindings.get(a)!.replace("Space", "Espacio")}` : label,
        click: () => (a === "main" ? web.open() : fire(a as Action)),
      })),
      { type: "separator" },
      { label: "Salir", click: () => app.quit() },
    ]),
  );
}
let pendingSync: Promise<void> | undefined;
function pump() {
  return pendingSync ??= syncOnce().finally(() => { pendingSync = undefined });
}
async function syncOnce() {
  if (working || configuring || !ready || Date.now() < hold) return;
  const api = client(),
    owner = user(),
    area = scope();
  working = true;
  try {
    if (!connected || !owner) {
      const grant = await remote(config).cookies.get({url:config.origin, name:"CF_Authorization"});
      if (!grant.length) { hold = Date.now()+15000; return; }
      await linkSession();
      return;
    }
    const now = Date.now(),
      rows = store.rows(area) as Job[];
    for (const row of rows)
      if (row.status === "done" && now - row.created > 86400000)
        store.remove(area, "op:" + row.id);
    const row = rows.find(
      (r) =>
        (["pending", "sending"].includes(r.status) ||
          (r.status === "attachment" && !!r.next)) &&
        (!r.next || r.next <= now),
    );
    if (!row && now - lastCheck < 180000) return;
    lastCheck = now;
    if ((await api.me()).id !== owner.id) throw Error("Identidad diferente");
    let cat = catalog();
    if (
      now - (store.get<number>(area, "updated") ?? 0) > 300000 ||
      !Object.keys(cat).length
    ) {
      cat = await api.catalog();
      store.put(area, "catalog", cat);
      store.put(area, "updated", now);
    }
    connected = true;
    if (row) {
      active = row.id;
      await deliver(row, cat[row.draft.project], api, (v) => {
        store.put(area, "op:" + row.id, v);
        if (v.next) hold = v.next;
        emit({ action: "refresh" });
      });
    }
    emit({ action: "refresh" });
  } catch (err) {
    const e = err as { retryMs?: number; kind?: string };
    connected = false;
    hold = Date.now() + Math.max(e.retryMs ?? 0, 30000);
    lastCheck = 0;
    if (e.kind === "login" && !errors.includes("Inicia sesión en Plane"))
      errors.push("Inicia sesión en Plane");
    emit({ action: "refresh" });
  } finally {
    active = "";
    working = false;
  }
}
async function configure(s: Settings, deviceKey?:string) {
  if (working || configuring)
    throw Error("Sincronización en curso. Vuelve a intentarlo.");
  configuring = true;
  try {
    const p = profileId(s), old = profile();
    if(s.engine==='openai'){
      const credential=deviceKey||store.get<string>(p,'stt');if(!credential)throw Error('Emparejamiento de voz necesario');await remi(credential)
    }
    if (p !== old) connected = false;
    if(s.engine==='openai'&&deviceKey)store.put(p,'stt',deviceKey)
    if(s.engine!=='openai')store.remove(p,'stt')
    bind(s);
    config = s;
    current = undefined;
    store.put("app", "settings", s);
    if (p === old) web.applySettings(config);
    else {
      const reopen = !!web.profileContents;
      web.destroy();
      web = new Shell(config, remote(config), local, show, base, afterAccess);
      if (reopen) web.open();
    }
    if (process.platform === "win32" && app.isPackaged)
      app.setLoginItemSettings({ openAtLogin: s.startup, args: ["--hidden"] });
    hold = 0;
    lastCheck = 0;
    emit({ action: "refresh" });
    setImmediate(() => void pump());
  } finally {
    configuring = false;
  }
}
function handlers() {
  function handle<T extends z.ZodType<unknown[]>>(
    key: string,
    schema: T,
    fn: (...args: z.output<T>) => unknown,
  ) {
    ipcMain.handle(key, async (e, ...args) => {
      const inline = e.sender === web?.profileContents;
      if (!e.senderFrame || e.senderFrame !== e.sender.mainFrame ||
          (inline ? !profileAction(key) || e.senderFrame.url !== url + "#profile-settings"
                  : e.sender !== local.webContents || e.senderFrame.url !== url))
        throw Error("Origen IPC incorrecto");
      const clean = schema.safeParse(args);
      if (!clean.success) throw Error("Datos no válidos");
      try {
        if (inline && key === "snapshot") return { ...snapshot(), rows: [], draft: undefined, catalog: {} };
        return await fn(...(clean.data as z.output<T>));
      } catch {
        throw Error(
          key === "configure"
            ? "Comprueba los ajustes y, si usas OpenAI, el enlace de voz con REMI."
            : "Operación no completada. Revisa la configuración y vuelve a intentarlo.",
        );
      }
    });
  }
  const none = z.tuple([]),
    one = z.tuple([z.uuid()]);
  handle("snapshot", none, snapshot);
  handle("update", z.tuple([z.enum(["status","check","download","cancel","install","releases"])]), updateController(local, () => !!active || configuring || quitting));
  handle("compact",z.tuple([z.boolean()]), (small)=>position(small));
  handle(
    "configure",
    z.tuple([settings,z.string().regex(/^pd_[A-Za-z0-9_-]{43}$/).optional()]),
    configure,
  );
  handle("save", z.tuple([draft.nullable()]), (d) =>
    d ? store.put(scope(), "draft", d) : store.remove(scope(), "draft"),
  );
  handle("submit", z.tuple([draft, z.uuid()]), (d, id) => {
    const p = catalog()[d.project];
    if (!user() || !p || !d.title.trim())
      throw Error("Destino o título pendiente");
    store.enqueue(scope(), id, d, p.id);
    void pump();
    return id;
  });
  handle("retry", one, (id) => {
    const r = store.get<Job>(scope(), "op:" + id);
    if (!r || id === active || r.status === "done") return;
    store.put(scope(), "op:" + id, {
      ...r,
      status: "pending",
      next: undefined,
    });
    void pump();
  });
  handle("discard", one, async (id) => {
    if (id === active) return;
    const area = scope();
    const answer = await dialog.showMessageBox(local, {
      type: "question",
      message: "¿Descartar la copia local? No se borrará nada en Plane.",
      buttons: ["Cancelar", "Descartar"],
      cancelId: 0,
      defaultId: 0,
    });
    if (answer.response === 1 && id !== active) store.remove(area, "op:" + id);
  });
  handle(
    "search",
    z.tuple([z.string().max(500), z.boolean()]),
    async (q, t) => {
      const api = client(),
        area = scope(),
        owner = user();
      try {
        if (api && owner && (await api.me()).id === owner.id) {
          const hits = await api.search(q, t, catalog());
          if (area !== scope()) return [];
          connected = true;
          return hits;
        }
      } catch {
        connected = false;
      }
      const today = new Intl.DateTimeFormat("sv-SE", {
        timeZone: "Europe/Madrid",
      }).format();
      return store
        .rows(area)
        .map((x) => x.remote)
        .filter(
          (h): h is Hit =>
            !!h &&
            (!t || h.date === today) &&
            [
              h.title,
              h.key,
              h.externalId,
              h.project,
              h.state,
              ...(h.labels ?? []),
            ]
              .join(" ")
              .toLowerCase()
              .includes(q.toLowerCase()),
        );
    },
  );
  handle("open", z.tuple([z.string().max(4096).optional()]), (link) => {
    if (link && new URL(link).origin !== config.origin) throw Error();
    web.open(link);
  });
  handle("browserLogin", none, () => web.signIn());
  handle("external", none, () => external.openExternal(config.origin));
  handle("close", none, () => {
    voice.cancel();
    local.hide();
  });
  handle("pick", none, async () => {
    const r = await dialog.showOpenDialog(local, {
      properties: ["openFile", "multiSelections"],
    });
    if (r.canceled) return [];
    const result: FileData[] = [];
    for (const f of r.filePaths.slice(0, 5)) {
      const st = await stat(f);
      if (!st.isFile() || st.size > 5242880) throw Error();
      const mime: Record<string, string> = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".pdf": "application/pdf",
        ".txt": "text/plain",
        ".md": "text/markdown",
      };
      result.push({
        name: basename(f),
        mime: mime[extname(f).toLowerCase()] ?? "application/octet-stream",
        data: (await readFile(f)).toString("base64"),
      });
    }
    return result;
  });
  handle("clip", none, clip);
  handle("screen", none, region);
  handle(
    "voice",
    z.tuple([
      z
        .instanceof(Float32Array)
        .refine((a) => a.length > 0 && a.length <= 16000 * 180),
    ]),
    (a) => voice.transcribe(a, config,store.get<string>(profile(),"stt")),
  );
  handle("cancelVoice", none, () => voice.cancel());
  handle(
    "model",
    z.tuple([
      z.enum(["download", "import", "delete"]),
      z.enum(["small", "base"]),
    ]),
    async (action, size) => {
      let path: string | undefined;
      if (action === "import") {
        const r = await dialog.showOpenDialog(web.settingsOwner, {
          properties: ["openFile"],
          filters: [{ name: "Modelo Whisper", extensions: ["bin"] }],
        });
        if (r.canceled) return;
        path = r.filePaths[0];
      }
      await voice.model(action, size, path);
      emit({ action: "refresh" });
    },
  );
  handle("logout", none, async () => {
    if (working || configuring) throw Error();
    configuring = true;
    try {
      const ses = remote(config);
      const reopen = !!web.profileContents;
      web.destroy();
      store.remove(profile(), "key");store.remove(profile(),"stt"); config.engine="local";store.put("app","settings",config);
      current = undefined;
      connected = false;
      await ses.clearStorageData();
      await ses.clearCache();
      web = new Shell(config, ses, local, show, base, afterAccess);
      if (reopen) web.open();
      emit({ action: "refresh" });
    } finally {
      configuring = false;
    }
  });
}
async function boot() {
  const dir = app.getPath("userData");
  if (
    process.platform === "linux" &&
    safeStorage.getSelectedStorageBackend() === "basic_text"
  )
    throw Error("No hay almacén protegido");
  store = new Vault(join(dir, "local.sqlite"), master(dir, safeStorage));
  config = store.get<Settings>("app", "settings") ?? structuredClone(defaults);
  // Migrate only the previous factory binding, and only once per device.
  const migrate = !store.get("app", "launcherV3") && config.keys.capture === "Ctrl+Alt+Space";
  const ses = session.fromPartition("local-ui");
  local = new BrowserWindow({
    icon,
    width: 760,
    height: 620,
    minWidth: 430,
    minHeight: 170,
    frame: false,
    backgroundColor: "#18191e",
    title: "Plane Desktop",
    show: false,
    alwaysOnTop: true,
    autoHideMenuBar: true,
    webPreferences: {
      session: ses,
      preload: join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  });
  const wc = local.webContents;
  wc.on("will-navigate", (e) => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: "deny" }));
  wc.on("will-attach-webview", (e) => e.preventDefault());
  const visibleLocal = (w: Electron.WebContents | null) => !!w && !w.isDestroyed() && (
    (w === wc && wc.getURL() === url && local.isVisible()) ||
    (w === web?.profileContents && w.getURL() === url + "#profile-settings" && web.settingsOwner.isVisible() && w.isFocused())
  );
  ses.setPermissionCheckHandler((w, p) => visibleLocal(w) && p === "media");
  ses.setPermissionRequestHandler((w, p, done, d) =>
    done(
      visibleLocal(w) &&
        p === "media" &&
        "mediaTypes" in d &&
        d.mediaTypes?.length === 1 &&
        d.mediaTypes[0] === "audio",
    ),
  );
  local.on("close", (e) => {
    if (!quitting) {
      e.preventDefault();
      emit({ action: "cancel" });
      voice.cancel();
      local.hide();
    }
  });
  voice = new Voice(dir, base, (progress: number) =>
    emit({ action: "progress", progress }),
  );
  web = new Shell(config, remote(config), local, show, base, afterAccess);
  tray = new Tray(icon);
  tray.setToolTip("Plane Desktop · Cliente independiente");
  tray.on("click", () => web.toggle());
  bind(config);
  if (migrate) {
    config.keys.capture = "Alt+Space";
    bind(config);
    store.put("app","settings",config);
  }
  store.put("app","launcherV3",true);
  handlers();
  await local.loadFile(html);
  ready = true;
  if (smoke) {
    store.put("test", "mark", { ok: true });
    if (!store.get<{ ok: boolean }>("test", "mark")?.ok) throw Error();
    await new Promise((resolve) => setTimeout(resolve, 900));
    const painted = await wc.executeJavaScript(
      "document.getElementById('root')?.childElementCount>0 && !!window.plane",
    );
    app.exit(painted ? 0 : 3);
    return;
  }
  const initialSync = pump();
  if (!process.argv.includes("--hidden")) {
    if (!store.get("app", "settings")) show({ action: "settings" });
    else {
      // Give a saved Access grant time to establish the board session before navigation.
      const initialShell = web;
      void Promise.race([initialSync, new Promise(resolve => setTimeout(resolve, 4000))])
        .then(() => { if (!quitting && web === initialShell && !local.isVisible()) web.open() });
    }
  }
  setInterval(() => void pump(), 5000);
  const cancel = () => {
    voice.cancel();
    emit({ action: "cancel" });
    local.hide();
  };
  powerMonitor.on("lock-screen", cancel);
  powerMonitor.on("suspend", cancel);
  powerMonitor.on("resume", () => {
    bind(config);
    emit({ action: "refresh" });
    lastCheck = 0;
    void pump();
  });
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (ready) web.open();
  });
  app.on("before-quit", () => {
    quitting = true;
    ready = false;
    globalShortcut.unregisterAll();
    voice?.cancel();
    web?.destroy();
    tray?.destroy();
  });
  app.on("will-quit", () => store?.close());
  app
    .whenReady()
    .then(boot)
    .catch(() => {
      if (smoke) {
        app.exit(2);
        return;
      }
      dialog.showErrorBox(
        "Plane Desktop",
        "No se pudo iniciar el almacenamiento seguro o la interfaz. Los datos no se enviarán.",
      );
      app.quit();
    });
}
