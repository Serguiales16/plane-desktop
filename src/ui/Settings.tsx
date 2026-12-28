import { Updates } from "./Updates";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  Check,
  Download,
  ExternalLink,
  Keyboard,
  Mic,
  RotateCcw,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserRound,
  X,
} from "lucide-react";
import type { Settings, Snapshot } from "../shared/types";
import {
  api,
  Confirm,
  Notice,
  Tool,
  shortcut,
  type Refresh,
  type Report,
} from "./common";
import { VoiceBar, type Voice } from "./voice";

const defaults: Record<string, string> = {
  capture: "Space",
  voice: "V",
  main: "P",
  search: "F",
  screen: "S",
  clip: "B",
};
const labels: Record<string, string> = {
  capture: "Nueva tarea",
  voice: "Dictar",
  main: "Abrir Plane",
  search: "Buscar",
  screen: "Recortar pantalla",
  clip: "Portapapeles",
};
const tabs = [
  ["Cuenta", UserRound],
  ["General", SlidersHorizontal],
  ["Atajos", Keyboard],
  ["Voz", Mic],
  ["Actualizaciones", RefreshCw],
] as const;

export function Preferences({
  snapshot,
  report,
  refresh,
  save,
  open,
  voice,
  progress,
  resetProgress,
  busy,
}: {
  snapshot: Snapshot;
  report: Report;
  refresh: Refresh;
  save: (s: Settings, token?: string, deviceKey?:string) => Promise<void>;
  open: () => void;
  voice: Voice;
  progress: number;
  resetProgress: () => void;
  busy: boolean;
}) {
  const [tab, setTab] = useState(0);
  const [s, set] = useState(snapshot.settings);
  const [confirm, ask] = useState<"logout" | "delete">();
  const [loginBusy, setLoginBusy] = useState(false);
  const [modelBusy, setModelBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const deviceKey=useRef<HTMLInputElement>(null);
  const token = useRef<HTMLInputElement>(null);
  const ready = snapshot.readyModels.includes(s.model);
  function patch(values: Partial<Settings>) {
    set({ ...s, ...values });
    setSaved(false);
  }
  function key(action: string, value: string) {
    patch({ keys: { ...s.keys, [action]: value } });
  }
  function record(e: KeyboardEvent, action: string) {
    if (
      ["Tab", "Escape"].includes(e.key) ||
      e.nativeEvent.isComposing ||
      e.getModifierState("AltGraph")
    )
      return;
    e.preventDefault();
    if (["Delete", "Backspace"].includes(e.key)) return key(action, "");
    const code = e.code.replace(/^(Key|Digit)/, "");
    if (
      (!e.ctrlKey && !e.altKey && !e.metaKey) ||
      !/^(?:Space|[A-Z0-9]|F(?:[1-9]|1\d|2[0-4]))$/.test(code)
    )
      return;
    key(
      action,
      [
        e.ctrlKey && "Ctrl",
        e.altKey && "Alt",
        e.shiftKey && "Shift",
        e.metaKey && "Super",
        code,
      ]
        .filter(Boolean)
        .join("+"),
    );
  }
  async function submit() {
    const value = token.current?.value.trim();
    if (token.current) token.current.value = "";
    try {
      const dk=deviceKey.current?.value.trim();if(deviceKey.current)deviceKey.current.value='';await save(s, value || undefined, dk || undefined);
      const result = await refresh();
      set(result.settings);
      setSaved(!result.errors.length);
    } catch (e) {
      report(e);
    }
  }
  async function model(action: "download" | "delete" | "import") {
    ask(undefined);
    setModelBusy(true);
    resetProgress();
    try {
      await api.model(action, s.model);
      await refresh();
    } catch (e) {
      report(e);
    } finally {
      setModelBusy(false);
    }
  }
  useEffect(() => {
    if (tab !== 3 || !navigator.mediaDevices) return;
    const load = () =>
      void navigator.mediaDevices
        .enumerateDevices()
        .then((all) =>
          setDevices(all.filter((d) => d.kind === "audioinput" && d.deviceId)),
        )
        .catch(report);
    load();
    navigator.mediaDevices.addEventListener("devicechange", load);
    return () =>
      navigator.mediaDevices.removeEventListener("devicechange", load);
  }, [tab, voice.phase]);
  return (
    <>
      <nav className="tabs line" aria-label="Secciones de ajustes">
        {tabs.map(([title, Icon], i) => (
          <button
            key={title}
            aria-pressed={tab === i}
            onClick={() => {
              voice.cancel();
              setTab(i);
            }}
          >
            <Icon />
            {title}
          </button>
        ))}
      </nav>
      <main className="settings">
        {!!snapshot.errors.length && (
          <Notice alert>{snapshot.errors.join(" · ")}</Notice>
        )}
        <fieldset hidden={tab !== 0} disabled={busy}>
          <h2>
            {snapshot.user
              ? `${snapshot.user.name} · ${snapshot.settings.workspace}`
              : "Conecta tu espacio de Plane"}
          </h2>
          <p>
            Autoriza Cloudflare en tu navegador y vuelve a Plane Desktop. Si Plane te pide iniciar sesión, hazlo en la aplicación. Para capturar tareas, valida tu clave personal de Plane.
          </p>
          <div className="two">
            <label className="field wide">
              Servidor HTTPS
              <input
                type="url"
                required
                value={s.origin}
                onChange={(e) => patch({ origin: e.target.value })}
              />
            </label>
            <label className="field">
              Espacio (slug)
              <input
                required
                maxLength={81}
                value={s.workspace}
                onChange={(e) => patch({ workspace: e.target.value })}
              />
            </label>
            <label className="field">
              Perfil local
              <input
                required
                maxLength={64}
                value={s.profile}
                onChange={(e) => patch({ profile: e.target.value })}
              />
            </label>
            <label className="field wide">
              Clave personal de Plane
              <input
                ref={token}
                type="password"
                maxLength={512}
                autoComplete="off"
                placeholder="Dejar en blanco para no cambiarla"
                onChange={() => setSaved(false)}
              />
            </label>
          </div>
          <div className="line wrap">
            {snapshot.settings.origin === "https://plane.serguialescloud.dev" && s.origin === snapshot.settings.origin && (
              <button className="primary" disabled={loginBusy} onClick={() => {
                setLoginBusy(true);
                void api.browserLogin().catch(report).finally(() => setLoginBusy(false));
              }}><ExternalLink aria-hidden />{loginBusy ? "Esperando al navegador…" : "Iniciar sesión en el navegador"}</button>
            )}
            <button className="outline" onClick={open}>
              Abrir Plane
            </button>
            {snapshot.settings.origin !== "https://plane.serguialescloud.dev" && (
              <button className="link" onClick={() => void api.external().catch(report)}>
                <ExternalLink /> Abrir en el navegador
              </button>
            )}
            <span className="grow" />
            <button onClick={() => ask("logout")}>Cerrar sesión</button>
          </div>
          <p>
            Usa un perfil distinto para cada cuenta. El borrador, los pendientes
            y sus adjuntos se conservan cifrados en este equipo.
          </p>
        </fieldset>
        {tab === 1 && (
          <fieldset disabled={busy}>
            <h2>Preferencias del dispositivo</h2>
            <div className="two">
              <p>Selecciona un proyecto en cada captura con las flechas, Alt + 1 o Alt + 2. Ninguno se elige automáticamente.</p>
              <label className="field">
                Tema local
                <select
                  value={s.theme}
                  onChange={(e) =>
                    patch({ theme: e.target.value as Settings["theme"] })
                  }
                >
                  <option value="system">Sistema</option>
                  <option value="light">Claro</option>
                  <option value="dark">Oscuro</option>
                </select>
              </label>
            </div>
            <label className="line">
              <input
                type="checkbox"
                checked={s.startup}
                onChange={(e) => patch({ startup: e.target.checked })}
              />
              Iniciar minimizado con Windows
            </label>
            <label className="line">
              <input
                type="checkbox"
                checked={s.tray}
                onChange={(e) => patch({ tray: e.target.checked })}
              />
              Al cerrar Plane, mantener en la bandeja
            </label>
            <p>
              Cliente personal independiente. El tema local no modifica la
              interfaz web de Plane.
            </p>
          </fieldset>
        )}
        {tab === 2 && (
          <fieldset disabled={busy}>
            <p>
              <strong>Atajo activo para nueva tarea: {shortcut(snapshot.captureKey ?? snapshot.settings.keys.capture) || "Desactivado"}</strong><br />
              Si Windows o PowerToys usa Alt + Espacio, prueba Ctrl + Alt + Espacio. Guarda los cambios para volver a intentar el registro.
            </p>
            {Object.keys(labels).map((action) => (
              <div className="line" key={action}>
                <label className="grow" htmlFor={action}>
                  {labels[action]}
                </label>
                <input
                  id={action}
                  className="accelerator"
                  value={shortcut(s.keys[action]) || ""}
                  readOnly
                  placeholder="Desactivado"
                  onKeyDown={(e) => record(e, action)}
                />
                <Tool
                  icon={X}
                  action={() => key(action, "")}
                  label={`Desactivar ${labels[action]}`}
                />
              </div>
            ))}
            <button
              className="outline"
              onClick={() =>
                patch({
                  keys: Object.fromEntries(
                    Object.entries(defaults).map(([k, v]) => [
                      k,
                      (k === "capture" ? "Alt+" : "Ctrl+Alt+") + v,
                    ]),
                  ),
                })
              }
            >
              <RotateCcw />
              Restaurar atajos
            </button>
          </fieldset>
        )}
        {tab === 3 && (
          <fieldset disabled={busy}>
            <h2>Dictado en español</h2>
<label className="field">Motor de dictado<select value={s.engine??'local'} onChange={e=>patch({engine:e.target.value as Settings['engine']})} disabled={voice.busy}><option value="local">Whisper · sin conexión</option><option value="openai">GPT-4o Transcribe · vía REMI</option></select></label>
{s.engine==='openai'&&<><p>Al activar este modo el audio del dictado viaja a REMI y a OpenAI. Requiere Internet y genera consumo de API. Solo se transcribe al detener la grabación. No se envía la tarea sin confirmar.</p><label className="field">Código del dispositivo (no es la clave OpenAI)<input ref={deviceKey} type="password" autoComplete="off" placeholder="pd_… · vacío si ya está vinculado"/></label></>}
<h3>Motor local opcional</h3>
            <p>
              Whisper multilingüe · revisión 5359861. El audio se procesa en el
              dispositivo y no se envía a Plane.
            </p>
            <div className="line wrap">
              <select
                aria-label="Modelo de voz"
                disabled={modelBusy}
                value={s.model}
                onChange={(e) =>
                  patch({ model: e.target.value as Settings["model"] })
                }
              >
                <option value="small">Small · 488 MB</option>
                <option value="base">Base · 148 MB</option>
              </select>
              {modelBusy ? (
                <>
                  <progress max={100} value={progress} />
                  {progress} %
                </>
              ) : ready ? (
                <>
                  <span className="line success">
                    <Check />
                    Instalado
                  </span>
                  <button className="outline" onClick={() => ask("delete")}>
                    <Trash2 />
                    Eliminar
                  </button>
                </>
              ) : (
                <>
                  <button
                    className="outline"
                    onClick={() => void model("download")}
                  >
                    <Download />
                    Descargar
                  </button>
                  <button onClick={() => void model("import")}>
                    <Upload />
                    Importar .bin
                  </button>
                </>
              )}
            </div>
            <div className="two">
              <label className="field">
                Micrófono
                <select
                  value={s.device}
                  disabled={voice.busy}
                  onChange={(e) => patch({ device: e.target.value })}
                >
                  <option value="">Predeterminado del sistema</option>
                  {devices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Micrófono ${i + 1}`}
                    </option>
                  ))}
                  {!!s.device &&
                    !devices.some((d) => d.deviceId === s.device) && (
                      <option value={s.device}>Dispositivo guardado</option>
                    )}
                </select>
              </label>
              <label className="field">
                Cortar tras silencio (s, 0 = no)
                <input
                  type="number"
                  min="0"
                  max="120"
                  value={s.silence}
                  onChange={(e) => patch({ silence: Number(e.target.value) })}
                />
              </label>
            </div>
            {voice.busy ? (
              <VoiceBar voice={voice} />
            ) : (
              <button
                className="outline"
                onClick={() => void voice.toggle(s.device)}
              >
                <Mic />
                Probar nivel
              </button>
            )}
            <label className="field">
              Vocabulario personalizado
              <textarea
                maxLength={600}
                rows={2}
                value={s.vocab}
                onChange={(e) => patch({ vocab: e.target.value })}
              />
            </label>
          </fieldset>
        )}
        {tab === 4 && <Updates blocked={busy || modelBusy || voice.busy} />}
      </main>
      {tab !== 4 && <footer className="line">
        <span className="grow subtle" role="status">
          {saved
            ? "Ajustes guardados"
            : snapshot.connected
              ? "Conectado a Plane"
              : "Sin conexión verificada"}
        </span>
        <button
          className="primary"
          disabled={busy || voice.busy || modelBusy}
          onClick={() => void submit()}
        >
          {busy
            ? "Guardando…"
            : tab === 0
              ? "Validar y guardar"
              : "Guardar ajustes"}
        </button>
      </footer>}
      {confirm && (
        <Confirm
          close={() => ask(undefined)}
          title={
            confirm === "logout" ? "¿Cerrar sesión?" : "¿Eliminar el modelo?"
          }
          label={confirm === "logout" ? "Cerrar sesión" : "Eliminar"}
          confirm={() => {
            if (confirm === "delete") void model("delete");
            else {
              ask(undefined);
              if (token.current) token.current.value = "";
              void api.logout().then(refresh).catch(report);
            }
          }}
        >
          {confirm === "logout"
            ? "Se quitará la clave y se cerrará la sesión web. Los pendientes y borradores locales no se borrarán."
            : "Tendrás que volver a instalarlo para dictar con este modelo."}
        </Confirm>
      )}
    </>
  );
}
