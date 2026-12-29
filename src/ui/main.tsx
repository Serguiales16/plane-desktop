import { useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ChevronRight,
  CloudOff,
  Inbox,
  PanelTop,
  Search,
  Settings2,
  SquarePen,
  X,
} from "lucide-react";
import type {
  Destination,
  EventData,
  FileData,
  Settings,
  Snapshot,
} from "../shared/types";
import {
  api,
  message,
  Notice,
  status,
  Tool,
  validate,
  type Page,
  type Refresh,
} from "./common";
import { useDraft } from "./draft";
import { useVoice } from "./voice";
import { Capture } from "./Capture";
import { Find, Offline, Queue } from "./Views";
import { Preferences } from "./Settings";
import "./styles.css";

const headings: Record<Page, string> = {
  capture: "Nueva tarea",
  queue: "Sincronización",
  search: "Buscar tareas",
  today: "Mis tareas de hoy",
  settings: "Ajustes",
  offline: "Sin conexión",
};
const inline = location.hash === "#profile-settings";
if (inline) document.documentElement.classList.add("profile-settings");
const root = createRoot(document.getElementById("root")!);
const backlog: EventData[] = [];
let receive: ((data: EventData) => void) | undefined;
let sequence = 0;

// Listen before the first snapshot: the tray may already have requested a dictation.
if (api)
  api.listen((event) => (receive ? receive(event) : backlog.push(event)));
async function refresh() {
  const request = ++sequence;
  const data = await api.snapshot();
  if (request === sequence) {
    const { origin, workspace, profile, theme } = data.settings;
    document.documentElement.dataset.theme = theme;
    root.render(
      <App
        key={JSON.stringify([origin, workspace, profile, data.user?.id])}
        snapshot={data}
        refresh={refresh}
      />,
    );
  }
  return data;
}
function start() {
  void refresh().catch(() =>
    root.render(
      <main className="empty">
        <h2>No se pudo abrir el almacenamiento local</h2>
        <p>Abre Plane Desktop y comprueba el acceso al perfil.</p>
        <button className="outline" onClick={start}>
          Reintentar
        </button>
      </main>,
    ),
  );
}
start();

function App({ snapshot, refresh }: { snapshot: Snapshot; refresh: Refresh }) {
  const [page, setPage] = useState<Page>("capture");
  const [error, setError] = useState("");
  const [warning, warn] = useState("");
  const [progress, setProgress] = useState(0);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [receipt, setReceipt] = useState("");
  const [openAfter, setOpenAfter] = useState("");
  const [session, newSession] = useState(0);
  const report = (e: unknown) => setError(message(e));
  const editor = useDraft(snapshot, report);
  const focus = (id = "title") =>
    requestAnimationFrame(() => document.getElementById(id)?.focus());
  const voice = useVoice(snapshot, editor, warn, report, () => focus());
  const { settings, rows, connected } = snapshot;
  const row = rows.find((r) => r.id === receipt);
  const pending = rows.filter((r) => r.status !== "done").length;
  function navigate(next: Page) {
    if (lock.current) return;
    if (voice.active.current !== "idle") voice.cancel();
    setPage(next);
    if (next !== "queue") setOpenAfter("");
    if (next === "capture") focus();
    if (next === "search" || next === "today") focus("search");
  }
  function selectProject(project: Destination) {
    const draft = editor.current.current;
    if (project === draft.project || voice.busy || lock.current) return;
    const { next, lost } = validate(
      { ...draft, project },
      snapshot.catalog[project],
    );
    warn(
      lost.length
        ? `Se retiraron valores incompatibles: ${lost.join(", ")}.`
        : "",
    );
    editor.replace(next);
  }
  function addFiles(files: FileData[]) {
    if (!files.length || lock.current) return;
    const all = [...(editor.current.current.files ?? []), ...files];
    if (all.length > 5 || all.some((f) => f.data.length > 7000000))
      return warn("Puedes añadir hasta cinco archivos de 5 MB cada uno.");
    editor.update({ files: all });
  }
  function paste(data: EventData) {
    if (data.file) addFiles([data.file]);
    else if (data.text?.trim()) {
      const d = editor.current.current;
      const text = data.text;
      const title = d.title || text.trim().split(/\r?\n/)[0].slice(0, 255);
      const description = [d.description, text].filter(Boolean).join("\n");
      if (description.length > 100000)
        return warn(
          "La descripción supera los 100 000 caracteres. Reduce el texto antes de pegar.",
        );
      editor.update({ title, description });
    } else warn("El portapapeles no contiene texto o una imagen compatible.");
    focus();
  }
  async function close(url?: string, openPlane = false) {
    if (lock.current) return;
    voice.cancel();
    try {
      await editor.flush();
      if (openPlane) await api.open(url);
      await api.close();
      setOpenAfter("");
      setPage("capture");
      newSession((v) => v + 1);
    } catch (e) {
      report(e);
    }
  }
  const open = (url?: string) => void close(url, true);
  async function save(s: Settings, deviceKey?: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      if (!inline) await editor.flush();
      await api.configure(s, deviceKey);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function send(mode: string, chosen: Destination) {
    if (
      lock.current ||
      voice.active.current !== "idle" ||
      !chosen ||
      chosen !== editor.current.current.project ||
      !snapshot.catalog[chosen] ||
      !editor.current.current.title.trim()
    )
      return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const id = await editor.submit();
      voice.setPreview(undefined);
      warn("");
      setReceipt(id);
      newSession((v) => v + 1);
      void refresh().catch(report);
      if (mode === "another") focus();
      else if (mode === "open") {
        setOpenAfter(id);
        setPage("queue");
      } else await api.close();
    } catch (e) {
      report(e);
      focus();
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useLayoutEffect(() => {
    const target = openAfter && rows.find((r) => r.id === openAfter)?.remote;
    if (target && page === "queue") {
      setOpenAfter("");
      open(target.url);
    }
  }, [rows, openAfter, page]);
  function event(data: EventData) {
    if (data.action === "refresh") {
      void refresh().catch(report);
      return;
    }
    if (data.action === "progress") {
      setProgress(data.progress ?? 0);
      return;
    }
    if (data.action === "cancel") {
      voice.cancel();
      setOpenAfter("");
      setPage("capture");
      newSession((v) => v + 1);
      void editor.flush().catch(report);
      return;
    }
    if (lock.current) return;
    if (data.action === "voice") {
      if (document.querySelector("dialog[open]")) return;
      if (voice.test && voice.active.current !== "idle") {
        voice.cancel();
        return;
      }
      setPage("capture");
      setOpenAfter("");
      void voice.toggle();
      return;
    }
    if (data.action === "capture") newSession((v) => v + 1);
    if (data.action === "main") return open();
    if (data.action === "screen") {
      void api.screen().catch(report);
      return;
    }
    if (data.action === "clip") {
      navigate("capture");
      paste(data);
      return;
    }
    navigate(data.action);
  }
  function keydown(e: KeyboardEvent) {
    if (
      e.isComposing ||
      e.keyCode === 229 ||
      document.querySelector("dialog[open]")
    )
      return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (e.repeat) return;
      if (voice.active.current !== "idle") {
        voice.cancel();
        focus();
      } else void close();
    }
  }
  useLayoutEffect(() => {
    if (page !== "capture") void api.compact(false).catch(report);
  }, [page]);
  useLayoutEffect(() => {
    receive = event;
    for (const data of backlog.splice(0)) event(data);
    if (!inline) window.addEventListener("keydown", keydown);
    return () => {
      receive = undefined;
      window.removeEventListener("keydown", keydown);
    };
  });
  if (inline) return (
    <>
      {error && <Notice alert close={() => setError("")}>{error}</Notice>}
      {warning && <Notice close={() => warn("")}>{warning}</Notice>}
      <Preferences snapshot={snapshot} report={report} voice={voice} progress={progress}
        resetProgress={() => setProgress(0)} refresh={refresh} save={save} busy={busy} />
    </>
  );
  const view = { snapshot, navigate, open, report };
  return (
    <>
      <header className="top line">
        <button
          className="brand"
          title="Abrir Plane"
          aria-label="Abrir Plane"
          onClick={() => open()}
        >
          <PanelTop />
        </button>
        <span
          className="workspace truncate"
          title={`${snapshot.user?.name ?? settings.profile} · ${settings.workspace}`}
        >
          {settings.workspace || "Plane"}
        </span>
        <ChevronRight className="crumb" />
        <h1 className="grow truncate">{headings[page]}</h1>
        {!connected && (
          <span className="offline line" title="Sin conexión verificada">
            <CloudOff />
            <span>{snapshot.linked === false ? "Cuenta sin vincular" : "Sin conexión"}</span>
          </span>
        )}
        <nav className="line" aria-label="Herramientas">
          <Tool
            icon={SquarePen}
            action={() => navigate("capture")}
            active={page === "capture"}
            label="Nueva tarea"
            hotkey={snapshot.captureKey ?? settings.keys.capture}
          />
          <Tool
            icon={Search}
            action={() => navigate("search")}
            active={page === "search" || page === "today"}
            label="Buscar tareas"
            hotkey={settings.keys.search}
          />
          <Tool
            icon={Inbox}
            action={() => navigate("queue")}
            active={page === "queue"}
            label={`Pendientes de sincronizar: ${pending}`}
          >
            {!!pending && <b>{pending}</b>}
          </Tool>
          <Tool
            icon={Settings2}
            action={() => navigate("settings")}
            active={page === "settings"}
            label="Ajustes"
          />
          <span className="divider" />
          <Tool
            icon={X}
            action={() => void close()}
            label="Cerrar"
            hotkey="Esc"
          />
        </nav>
      </header>
      {error && (
        <Notice alert close={() => setError("")}>
          {error}
        </Notice>
      )}
      {page === "capture" && (
        <>
          {receipt && (
            <Notice close={() => setReceipt("")}>
              <button
                className="link"
                onClick={() =>
                  row?.remote ? open(row.remote.url) : navigate("queue")
                }
              >
                {row ? status(row) : "Guardada en este equipo"}
              </button>
            </Notice>
          )}
          <Capture
            key={session}
            {...view}
            editor={editor}
            warning={warning}
            warn={warn}
            voice={voice}
            submitting={busy}
            selectProject={selectProject}
            addFiles={addFiles}
            send={(mode, chosen) => void send(mode, chosen)}
            clip={() => void api.clip().then(paste).catch(report)}
          />
        </>
      )}
      {page === "settings" && (
        <Preferences
          {...view}
          open={() => open()}
          voice={voice}
          progress={progress}
          resetProgress={() => setProgress(0)}
          refresh={refresh}
          save={save}
          busy={busy}
        />
      )}
      {(page === "search" || page === "today") && (
        <Find {...view} refresh={refresh} today={page === "today"} />
      )}
      {page === "queue" && (
        <Queue {...view} editor={editor} refresh={refresh} />
      )}
      {page === "offline" && <Offline {...view} />}
    </>
  );
}
