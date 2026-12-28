import { useEffect, useRef, useState } from "react";
import {
  ArrowUpRight,
  CalendarCheck,
  CheckCircle2,
  CloudOff,
  ExternalLink,
  Inbox,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import type { Hit, Row, Snapshot } from "../shared/types";
import {
  api,
  Confirm,
  message,
  Notice,
  status,
  Tool,
  when,
  type Navigate,
  type Refresh,
  type Report,
} from "./common";
import type { Editor } from "./draft";

type View = {
  snapshot: Snapshot;
  navigate: Navigate;
  report: Report;
  open: (url?: string) => void;
};

export function Offline({ navigate, open, report }: Omit<View, "snapshot">) {
  return (
    <main className="empty">
      <CloudOff />
      <h2>No se pudo abrir Plane</h2>
      <p>La captura y los pendientes siguen disponibles en tu equipo.</p>
      <div className="line wrap">
        <button className="primary" onClick={() => open()}>
          <RefreshCw />
          Reintentar
        </button>
        <button className="outline" onClick={() => navigate("capture")}>
          <Plus />
          Nueva tarea
        </button>
        <button className="outline" onClick={() => navigate("queue")}>
          <Inbox />
          Pendientes
        </button>
      </div>
      <button
        className="link"
        onClick={() => void api.external().catch(report)}
      >
        <ExternalLink /> Abrir Plane en el navegador
      </button>
    </main>
  );
}

export function Find({
  snapshot,
  navigate,
  open,
  today,
  refresh,
  report,
}: View & { today: boolean; refresh: Refresh }) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [active, select] = useState(0);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(true);
  const [revision, reload] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setBusy(true);
    setError("");
    setHits([]);
    select(0);
    const timer = setTimeout(
      () => {
        api
          .search(query.trim(), today)
          .then((results) => {
            if (live) {
              setHits(results);
              void refresh().catch(report);
            }
          })
          .catch((e) => {
            if (live) setError(message(e));
          })
          .finally(() => {
            if (live) setBusy(false);
          });
      },
      query ? 250 : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [query, today, revision, snapshot.connected]);
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);
  return (
    <>
      <section className="search">
        <div className="line">
          <input
            id="search"
            maxLength={500}
            type="search"
            aria-label="Buscar tareas"
            autoFocus
            autoComplete="off"
            placeholder="Texto, ID, proyecto, etiqueta o estado…"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setBusy(true);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || busy || !hits.length) return;
              if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                e.preventDefault();
                select(
                  (active + (e.key === "ArrowDown" ? 1 : -1) + hits.length) %
                    hits.length,
                );
              }
              if (e.key === "Enter" && !e.repeat && hits[active]) {
                e.preventDefault();
                open(hits[active].url);
              }
            }}
          />
          <Tool
            icon={RefreshCw}
            label="Actualizar búsqueda"
            disabled={busy}
            action={() => reload((n) => n + 1)}
          />
        </div>
        <div className="line wrap">
          <div className="segments">
            <button aria-pressed={!today} onClick={() => navigate("search")}>
              <Search />
              Todas
            </button>
            <button aria-pressed={today} onClick={() => navigate("today")}>
              <CalendarCheck />
              Mis tareas de hoy
            </button>
          </div>
          <span className="grow" />
          <span className="subtle" role="status">
            {busy ? "Buscando…" : `${hits.length} resultados`}
          </span>
        </div>
        {!snapshot.connected && (
          <Notice>
            Sin conexión · Solo resultados locales.{" "}
            {snapshot.updated
              ? `Última actualización: ${when(snapshot.updated)}.`
              : "Antigüedad desconocida."}
          </Notice>
        )}
        {error && <Notice alert>{error}</Notice>}
      </section>
      <main className="results" ref={list}>
        {hits.map((h, i) => (
          <button
            key={h.id}
            aria-current={active === i}
            onFocus={() => select(i)}
            onClick={() => open(h.url)}
          >
            <span className="key">{h.key || h.id}</span>
            <span className="grow truncate">
              {h.title}
              <small className="truncate">
                {[h.project, h.state, ...(h.labels ?? []), h.date, h.externalId]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </span>
            <ArrowUpRight />
          </button>
        ))}
        {!busy && !error && !hits.length && (
          <div className="empty">
            <Search />
            <h2>Sin resultados</h2>
            <p>Prueba otro término o cambia de filtro.</p>
          </div>
        )}
      </main>
      <footer className="line subtle">
        <kbd>↑</kbd>
        <kbd>↓</kbd> Recorrer <kbd>Enter</kbd> Abrir en Plane
      </footer>
    </>
  );
}

export function Queue({
  snapshot,
  navigate,
  open,
  report,
  editor,
  refresh,
}: View & { editor: Editor; refresh: Refresh }) {
  const [confirm, setConfirm] = useState<{ row: Row; edit: boolean }>();
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState(false);
  const pending = snapshot.rows.filter((r) => r.status !== "done");
  const rows = history
    ? snapshot.rows.filter((r) => r.status === "done")
    : pending;
  async function run(action: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setConfirm(undefined);
    try {
      await action();
      await refresh();
    } catch (e) {
      report(e);
    } finally {
      setBusy(false);
    }
  }
  async function remove(row: Row, edit: boolean) {
    if (edit) {
      if (row.remote || row.status !== "error" || editor.state !== "clean")
        throw Error("Revisa los pendientes y el borrador antes de continuar.");
      editor.replace(row.draft);
      await editor.flush();
    }
    await api.discard(row.id);
    if (edit) {
      const updated = await refresh();
      if (updated.rows.some((item) => item.id === row.id)) {
        await editor.clear();
        return;
      }
      navigate("capture");
    }
  }
  return (
    <>
      <section className="line strip wrap">
        <div className="segments">
          <button aria-pressed={!history} onClick={() => setHistory(false)}>
            Pendientes · {pending.length}
          </button>
          <button aria-pressed={history} onClick={() => setHistory(true)}>
            Creadas recientemente
          </button>
        </div>
        <span className="grow" />
        <Tool
          icon={RefreshCw}
          label="Actualizar"
          disabled={busy}
          action={() => void run(refresh)}
        />
      </section>
      <main className="queue">
        {!rows.length && (
          <div className="empty">
            <CheckCircle2 />
            <h2>
              {history
                ? "Sin confirmaciones recientes"
                : "No hay tareas pendientes"}
            </h2>
            <button className="outline" onClick={() => navigate("capture")}>
              <Plus />
              Nueva tarea
            </button>
          </div>
        )}
        {rows.map((r) => (
          <article key={r.id}>
            <div className="line wrap">
              <span className="subtle grow">
                {snapshot.catalog[r.draft.project]?.name ?? r.draft.project} · {when(r.created)}
              </span>
              <strong className={`status ${r.status}`}>{status(r)}</strong>
            </div>
            <h2>{r.draft.title}</h2>
            {r.message && <p>{r.message}</p>}
            {!!r.next && r.next > Date.now() && (
              <p>Próximo intento: {when(r.next)}</p>
            )}
            {(r.draft.description ||
              !!r.draft.files?.length ||
              !!r.draft.module) && (
              <details>
                <summary>Detalles</summary>
                <p className="preserve">{r.draft.description}</p>
                {!!r.draft.module && (
                  <p>Módulo: {r.moduleDone ? "añadido" : "pendiente"}</p>
                )}
                {r.draft.files?.map((f, i) => (
                  <p key={i}>
                    {f.name} · {(r.uploaded ?? 0) > i ? "subido" : "pendiente"}
                  </p>
                ))}
              </details>
            )}
            <div className="line wrap actions">
              {r.remote && (
                <button className="link" onClick={() => open(r.remote!.url)}>
                  Abrir {r.remote.key}
                  <ArrowUpRight />
                </button>
              )}
              {r.status === "login" && (
                <button
                  className="outline"
                  onClick={() => navigate("settings")}
                >
                  Inicia sesión
                </button>
              )}
              {r.status === "uncertain" && !r.remote && (
                <button className="outline" onClick={() => navigate("search")}>
                  Revisar en Plane
                </button>
              )}
              {["pending", "error", "attachment", "login"].includes(
                r.status,
              ) && (
                <button
                  className="outline"
                  disabled={busy}
                  onClick={() => void run(() => api.retry(r.id))}
                >
                  <RefreshCw />{" "}
                  {r.remote ? "Reintentar pendientes" : "Reintentar"}
                </button>
              )}
              {r.status === "error" && !r.remote && (
                <button
                  className="outline"
                  disabled={busy || editor.state !== "clean"}
                  title="Necesitas un borrador vacío"
                  onClick={() => setConfirm({ row: r, edit: true })}
                >
                  <Pencil />
                  Editar destino
                </button>
              )}
              <span className="grow" />
              {r.status !== "sending" && (
                <Tool
                  icon={Trash2}
                  label="Descartar registro local"
                  disabled={busy}
                  action={() => void run(() => remove(r, false))}
                />
              )}
            </div>
          </article>
        ))}
      </main>
      {confirm && (
        <Confirm
          close={() => setConfirm(undefined)}
          title={
            confirm.edit
              ? "¿Mover al borrador?"
              : "¿Descartar el registro local?"
          }
          label={confirm.edit ? "Mover al borrador" : "Descartar"}
          confirm={() => void run(() => remove(confirm.row, confirm.edit))}
        >
          {confirm.edit
            ? "Se retirará de pendientes después de guardar una copia editable. Tendrás que confirmar otra vez."
            : "Se eliminarán los datos y adjuntos locales de este registro. No se borrará ninguna tarea de Plane."}
        </Confirm>
      )}
    </>
  );
}
