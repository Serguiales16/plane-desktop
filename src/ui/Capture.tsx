import {
  useLayoutEffect,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  AlignLeft,
  AudioLines,
  BriefcaseBusiness,
  CalendarDays,
  Check,
  ChevronDown,
  CircleDashed,
  Clipboard,
  CornerDownLeft,
  File,
  Layers,
  Mic,
  Paperclip,
  Scan,
  Signal,
  SquarePen,
  Tags,
  Trash2,
  UserRound,
  UserRoundPlus,
  X,
  type LucideIcon,
} from "lucide-react";
import type {
  Destination,
  FileData,
  Option,
  Priority,
  Snapshot,
} from "../shared/types";
import type { Editor } from "./draft";
import {
  api,
  Confirm,
  Modal,
  Notice,
  Tool,
  validate,
  type Navigate,
  type Report,
} from "./common";
import { VoiceBar, type Voice } from "./voice";

const priorities: Record<Priority, string> = {
  none: "Sin prioridad",
  urgent: "Urgente",
  high: "Alta",
  medium: "Media",
  low: "Baja",
};

function Choice({
  icon: Icon,
  label,
  options,
  placeholder,
  value,
  change,
}: {
  icon: LucideIcon;
  label: string;
  options: Option[];
  placeholder: string;
  value?: string;
  change: (id: string | undefined) => void;
}) {
  return (
    <label className="field">
      <span>
        <Icon />
        {label}
      </span>
      <select
        aria-label={label}
        disabled={!options.length}
        value={value ?? ""}
        onChange={(e) => change(e.target.value || undefined)}
      >
        <option value="">{placeholder}</option>
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
    </label>
  );
}

function Attachment({ file, remove }: { file: FileData; remove: () => void }) {
  const [src, setSrc] = useState("");
  useEffect(() => {
    if (!/^image\/(png|jpeg|webp|gif)$/i.test(file.mime)) return;
    try {
      const bytes = Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0));
      const url = URL.createObjectURL(new Blob([bytes], { type: file.mime }));
      setSrc(url);
      return () => URL.revokeObjectURL(url);
    } catch {
      setSrc("");
    }
  }, [file]);
  return (
    <div className="attachment line">
      {src ? <img src={src} alt={`Vista previa de ${file.name}`} /> : <File />}
      <span className="truncate" title={file.name}>
        {file.name}
      </span>
      <Tool icon={X} label={`Quitar ${file.name}`} action={remove} />
    </div>
  );
}

export function Capture({
  snapshot,
  editor,
  voice,
  navigate,
  report,
  warning,
  warn,
  submitting,
  send,
  clip,
  addFiles,
  selectProject,
}: {
  snapshot: Snapshot;
  editor: Editor;
  voice: Voice;
  navigate: Navigate;
  report: Report;
  warning: string;
  warn: (s: string) => void;
  submitting: boolean;
  send: (mode: string, chosen: Destination) => void;
  clip: () => void;
  addFiles: (files: FileData[]) => void;
  selectProject: (project: Destination) => void;
}) {
  const [details, setDetails] = useState(false);
  // A restored draft or speech hint is never an explicit selection.
  const [choice, setChoice] = useState<Destination>();
  const [mode, setMode] = useState("close");
  useEffect(() => {
    if (editor.state === "clean") expand(false);
  }, [editor.state]);
  const [description, expand] = useState(!!editor.draft.description);
  const [labels, setLabels] = useState(false);
  const [filter, setFilter] = useState("");
  const [discard, setDiscard] = useState(false);
  const [picking, setPicking] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const { draft, update, state } = editor;
  const { catalog, settings } = snapshot;
  const destinations: Destination[] = ["Personal", "UPANGO", ...(Object.keys(catalog) as Destination[])
    .filter(p => p.startsWith("project:")).sort((a,b) => (catalog[a]?.name ?? "").localeCompare(catalog[b]?.name ?? ""))];
  const chosen = details && choice === draft.project ? choice : undefined;
  const project = chosen ? catalog[chosen] : undefined;
  const compact =
    !details &&
    !voice.busy &&
    !voice.preview &&
    !draft.files?.length &&
    !warning;
  useLayoutEffect(() => {
    void api.compact(compact).catch(report);
  }, [compact]);
  useLayoutEffect(() => {
    document.getElementById("title")?.focus();
  }, []);
  useEffect(() => {
    if (choice && choice !== draft.project) setChoice(undefined);
  }, [draft.project, choice]);
  const { lost, next } = validate(draft, project);
  const invalid = !!project && !!lost.length;
  const disabled = submitting || voice.busy || picking;
  const oversized =
    draft.title.length > 255 || draft.description.length > 100000;
  const canSend =
    !oversized && !!draft.title.trim() && !!project && !invalid && !disabled;
  const selected =
    project?.labels.filter((o) => draft.labels?.includes(o.id)) ?? [];
  const focus = () =>
    document.getElementById("title")?.focus();
  useEffect(() => {
    if (draft.description) expand(true);
  }, [draft.description]);
  function choose(p: Destination) {
    if (disabled || !details) return;
    setChoice(p);
    selectProject(p);
    focus();
  }
  useLayoutEffect(() => {
    function key(e: globalThis.KeyboardEvent) {
      if (
        !details ||
        disabled ||
        e.isComposing ||
        e.keyCode === 229 ||
        e.repeat ||
        e.metaKey ||
        e.ctrlKey ||
        e.shiftKey ||
        e.getModifierState("AltGraph") ||
        document.querySelector("dialog[open]")
      )
        return;
      const digit = /^Digit[1-9]$/.test(e.code) ? e.code.slice(-1) : e.key;
      if (e.altKey && /^[1-9]$/.test(digit) && destinations[Number(digit)-1]) {
        e.preventDefault();
        choose(destinations[Number(digit)-1]);
      } else if (
        !e.altKey &&
        e.target instanceof Element &&
        e.target.matches("#title,.segments button") &&
        ["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft"].includes(e.key)
      ) {
        e.preventDefault();
        const forward = e.key === "ArrowDown" || e.key === "ArrowRight";
        const start = chosen ? destinations.indexOf(chosen) : -1;
        const count = destinations.length;
        const index = start >= 0 ? (start + (forward ? 1 : -1) + count) % count :
          e.key === "ArrowDown" ? 0 : e.key === "ArrowRight" ? 1 : count - 1;
        choose(destinations[index]);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  function confirm() {
    if (chosen && canSend) send(mode, chosen);
  }
  function showDescription() {
    expand(true);
    requestAnimationFrame(() => area.current?.focus());
  }
  function enter(e: KeyboardEvent, multiline = false) {
    if (
      e.key !== "Enter" ||
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229 ||
      e.altKey ||
      e.metaKey
    )
      return;
    if (multiline && (!e.ctrlKey || e.shiftKey)) return;
    e.preventDefault();
    if (e.repeat || disabled) return;
    if (!details) {
      if (draft.title.trim()) setDetails(true);
      return;
    }
    if (e.shiftKey) {
      update({ description: draft.description + "\n" });
      showDescription();
      return;
    }
    confirm();
  }
  async function pick() {
    setPicking(true);
    try {
      addFiles(await api.pick());
    } catch (error) {
      report(error);
    } finally {
      setPicking(false);
      focus();
    }
  }
  return (
    <>
      <main className={`capture ${compact ? "launcher" : "expanded"}`}>
        <div className="prompt line">
          <SquarePen aria-hidden="true" />
          <input
            id="title"
            maxLength={255}
            aria-label="Título"
            autoFocus
            autoComplete="off"
            placeholder="¿Qué necesitas hacer?"
            disabled={disabled}
            value={draft.title}
            onChange={(e) => update({ title: e.target.value })}
            onKeyDown={(e) => enter(e)}
          />
          {!details && (
            <button
              className="advance"
              title="Elegir proyecto"
              disabled={disabled || !draft.title.trim()}
              onClick={() => {
                setDetails(true);
                focus();
              }}
            >
              Continuar <CornerDownLeft />
            </button>
          )}
        </div>
        {details && (
          <section className="reveal">
            <p className="subtle" role="status">
              {chosen
                ? "Proyecto"
                : "Elige un proyecto con las flechas, el ratón o un atajo"}
            </p>
            <div className="line wrap destination">
              <div className="segments" aria-label="Destino" role="group">
                {destinations.map((p, i) => (
                  <button
                    key={p}
                    disabled={disabled}
                    aria-pressed={chosen === p}
                    title={catalog[p]?.name ?? p}
                    aria-keyshortcuts={i < 9 ? `Alt+${i + 1}` : undefined}
                    onClick={() => {
                      choose(p);
                    }}
                  >
                    {i ? <BriefcaseBusiness /> : <UserRound />}
                    {catalog[p]?.name ?? p}
                    {i < 9 && <kbd>Alt {i + 1}</kbd>}
                  </button>
                ))}
              </div>
              <span className="grow" />
              <span className="subtle line">
                {chosen === "UPANGO" ? "UPANGO · Solo Plane" : "Solo Plane"}
              </span>
            </div>
          </section>
        )}
        {oversized && (
          <Notice alert>
            Máximo de 255 caracteres en el título y 100 000 en la descripción.
          </Notice>
        )}
        {chosen && !project && (
          <Notice alert>
            {snapshot.linked === false
              ? "Inicia sesión con Cloudflare para cargar tus proyectos. Tu borrador permanece en este equipo."
              : snapshot.connected
                ? `No se encontró ${draft.project}. Revisa el espacio y tus permisos.`
                : `Sin conexión y sin datos de ${draft.project}. Tu borrador sigue en este equipo.`}{" "}
            <button className="link" onClick={() => navigate("settings")}>
              Abrir Cuenta
            </button>
            .
          </Notice>
        )}
        {invalid && (
          <Notice alert>
            Ya no disponible: {lost.join(", ")}.{" "}
            <button className="link" onClick={() => editor.replace(next)}>
              Retirar valores
            </button>
          </Notice>
        )}
        {warning && (
          <Notice alert close={() => warn("")}>
            {warning}
          </Notice>
        )}
        <div className="composer">
          {details &&
            (description ? (
              <textarea
                ref={area}
                maxLength={100000}
                aria-label="Descripción"
                rows={3}
                disabled={disabled}
                placeholder="Añade contexto, enlaces o notas…"
                value={draft.description}
                onChange={(e) => update({ description: e.target.value })}
                onKeyDown={(e) => enter(e, true)}
              />
            ) : (
              <button
                className="description"
                disabled={disabled}
                onClick={showDescription}
              >
                <AlignLeft /> Añadir descripción
              </button>
            ))}
          {!!draft.files?.length && (
            <div className="line wrap files">
              {draft.files.map((file, i) => (
                <Attachment
                  key={`${i}:${file.name}`}
                  file={file}
                  remove={() => {
                    if (!disabled)
                      update({ files: draft.files?.filter((_, j) => i !== j) });
                  }}
                />
              ))}
            </div>
          )}
          {voice.busy ? (
            <VoiceBar voice={voice} />
          ) : (
            <div className="line wrap tools">
              <Tool
                icon={Mic}
                label="Dictar"
                hotkey={settings.keys.voice}
                disabled={disabled}
                action={() => void voice.toggle()}
              >
                {voice.online ? "Dictar · OpenAI" : "Dictar"}
              </Tool>
              <span className="divider" />
              <Tool
                icon={Paperclip}
                label="Adjuntar archivo"
                disabled={disabled}
                action={() => void pick()}
              >
                {picking ? "Abriendo…" : "Adjuntar"}
              </Tool>
              <Tool
                icon={Clipboard}
                label="Pegar"
                hotkey={settings.keys.clip}
                disabled={disabled}
                action={clip}
              >
                Pegar
              </Tool>
              <Tool
                icon={Scan}
                label="Recortar pantalla"
                hotkey={settings.keys.screen}
                disabled={disabled}
                action={() => void api.screen().catch(report)}
              >
                Recortar
              </Tool>
              <span className="grow" />
              <Tool
                icon={Trash2}
                label="Descartar borrador"
                disabled={disabled || state === "clean"}
                action={() => setDiscard(true)}
              />
            </div>
          )}
        </div>
        {voice.preview && (
          <details className="transcript">
            <summary>
              <AudioLines /> Transcripción {voice.online ? "OpenAI" : "local"} ·{" "}
              {voice.preview.ms} ms <ChevronDown />
            </summary>
            <textarea
              disabled={disabled}
              aria-label="Transcripción"
              rows={2}
              value={voice.preview.text}
              onChange={(e) =>
                voice.setPreview({ ...voice.preview!, text: e.target.value })
              }
            />
            <div className="line wrap">
              <span className="grow subtle">
                Reinterpretar sustituye los cambios tras el dictado.
              </span>
              <button
                className="outline"
                disabled={disabled || !voice.preview.text.trim()}
                onClick={() => voice.apply(voice.preview!)}
              >
                Reinterpretar
              </button>
              <button onClick={() => voice.setPreview(undefined)}>
                Ocultar
              </button>
            </div>
          </details>
        )}
        {details && (
          <fieldset className="properties reveal" disabled={disabled}>
            <Choice
              icon={CircleDashed}
              label="Estado"
              options={project?.states ?? []}
              value={draft.state}
              placeholder={
                project?.states.find((o) => o.id === project.defaultState)
                  ?.name ?? "Predeterminado"
              }
              change={(state) => update({ state })}
            />
            <Choice
              icon={Signal}
              label="Prioridad"
              options={Object.entries(priorities)
                .slice(1)
                .map(([id, name]) => ({ id, name }))}
              placeholder={priorities.none}
              value={draft.priority === "none" ? undefined : draft.priority}
              change={(p) => update({ priority: (p ?? "none") as Priority })}
            />
            <label className="field">
              <span>
                <CalendarDays />
                Vencimiento
              </span>
              <input
                type="date"
                aria-label="Vencimiento"
                value={draft.date ?? ""}
                onChange={(e) => update({ date: e.target.value || undefined })}
              />
            </label>
            <div className="field">
              <span>
                <Tags />
                Etiquetas
              </span>
              <button
                className="outline"
                aria-label="Elegir etiquetas"
                disabled={!project?.labels.length}
                onClick={() => {
                  setFilter("");
                  setLabels(true);
                }}
              >
                <span className="truncate grow">
                  {selected.map((o) => o.name).join(", ") || "Sin etiquetas"}
                </span>
                <ChevronDown />
              </button>
            </div>
            <Choice
              icon={Layers}
              label="Módulo"
              options={project?.modules ?? []}
              placeholder="Sin módulo"
              value={draft.module}
              change={(module) => update({ module })}
            />
            <Choice
              icon={UserRoundPlus}
              label="Responsable"
              options={project?.members ?? []}
              placeholder="Sin asignar"
              value={draft.assignee}
              change={(assignee) => update({ assignee })}
            />
          </fieldset>
        )}
      </main>
      {details && (
        <footer className="line wrap">
          <span className="subtle grow" role="status">
            {
              {
                clean: "Borrador",
                dirty: "Guardando borrador…",
                saved: "Borrador local",
                failed: "Borrador sin guardar",
              }[state]
            }
          </span>
          <select
            aria-label="Después de crear"
            value={mode}
            disabled={disabled}
            onChange={(e) => setMode(e.target.value)}
          >
            <option value="close">Cerrar al crear</option>
            <option value="another">Crear otra</option>
            <option value="open">Abrir en Plane</option>
          </select>
          <button
            className="primary"
            disabled={!canSend}
            onClick={confirm}
            title="Enter en el título · Ctrl + Enter en la descripción"
          >
            {submitting ? "Guardando…" : "Crear tarea"}
            <CornerDownLeft />
          </button>
        </footer>
      )}
      {labels && (
        <Modal title="Etiquetas" close={() => setLabels(false)}>
          <input
            autoFocus
            aria-label="Buscar etiqueta"
            placeholder="Buscar etiqueta"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <div className="choices">
            {project?.labels
              .filter((o) =>
                o.name.toLowerCase().includes(filter.toLowerCase()),
              )
              .map((o) => (
                <label key={o.id} className="line">
                  <input
                    type="checkbox"
                    checked={!!draft.labels?.includes(o.id)}
                    onChange={(e) =>
                      update({
                        labels: e.target.checked
                          ? [...(draft.labels ?? []), o.id]
                          : draft.labels?.filter((id) => id !== o.id),
                      })
                    }
                  />
                  {o.name}
                </label>
              ))}
          </div>
          <button className="primary" onClick={() => setLabels(false)}>
            <Check />
            Listo
          </button>
        </Modal>
      )}
      {discard && (
        <Confirm
          close={() => setDiscard(false)}
          title="¿Descartar borrador?"
          label="Descartar"
          confirm={() => {
            setDiscard(false);
            setChoice(undefined);
            setDetails(false);
            voice.setPreview(undefined);
            warn("");
            expand(false);
            void editor.clear().catch(report);
            focus();
          }}
        >
          Se eliminarán el texto y los archivos locales de esta captura. No se
          enviará nada.
        </Confirm>
      )}
    </>
  );
}
