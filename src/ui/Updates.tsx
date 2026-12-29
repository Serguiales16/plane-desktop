import { useEffect, useState } from "react";
import { Download, ExternalLink, RefreshCw, ShieldCheck } from "lucide-react";
import type { UpdateAction, UpdateStatus } from "../shared/types";
import { api } from "./common";
export function Updates({ blocked }: { blocked: boolean }) {
  const [s, set] = useState<UpdateStatus>(),
    [error, fail] = useState("");
  const active =
    s?.phase === "downloading" ||
    s?.phase === "checking" ||
    s?.phase === "installing";
  useEffect(() => {
    let alive = true;
    async function refresh() {
      try {
        const next = await api.update("status");
        if (alive) set(next);
      } catch {
        if (alive) fail("No se pudo consultar la versión instalada.");
      }
    }
    void refresh();
    const timer = setInterval(() => {
      if (active) void refresh();
    }, 350);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [active]);
  async function run(action: UpdateAction) {
    fail("");
    if (s && ["check", "download", "install"].includes(action))
      set({
        ...s,
        error: undefined,
        progress: 0,
        phase:
          action === "check"
            ? "checking"
            : action === "download"
              ? "downloading"
              : "installing",
      });
    try {
      set(await api.update(action));
    } catch {
      fail("No se completó la operación. Vuelve a intentarlo.");
      set(s);
    }
  }
  if (!s)
    return <p role="status">{error || "Consultando la versión instalada…"}</p>;
  if (s.localBuild) return (
    <fieldset className="updates">
      <h2>Plane Desktop · Compilación local</h2>
      <p>Versión {s.current} · Windows x64</p>
      <p>Para actualizar, usa Actualizar-Plane.ps1 desde tu repositorio. Esta copia no instala versiones de Releases.</p>
    </fieldset>
  );
  const text = {
    idle: "Busca nuevas versiones cuando quieras.",
    current: "Tienes la última versión.",
    checking: "Buscando actualizaciones…",
    available: `Versión ${s.version} disponible`,
    downloading: `Descargando ${s.version} · ${s.progress ?? 0} %`,
    ready: `Versión ${s.version} lista para instalar`,
    installing: "Preparando la instalación…",
  }[s.phase];
  return (
    <fieldset className="updates">
      <div className="line">
        <div className="grow">
          <h2>Plane Desktop</h2>
          <p>Versión instalada: {s.current} · Windows x64</p>
        </div>
        <button onClick={() => void run("releases")}>
          <ExternalLink aria-hidden />
          Ver Releases
        </button>
      </div>
      <section className="update-card">
        <strong role="status">{text}</strong>
        {s.phase === "downloading" && (
          <progress
            aria-label="Progreso de descarga"
            max={100}
            value={s.progress ?? 0}
          />
        )}
        {s.version && (
          <p>
            {s.phase === "ready"
              ? "SHA-256 verificado"
              : `${((s.size ?? 0) / 1000000).toFixed(1)} MB`}
            {s.unsigned
              ? " · Sin firma digital. Windows puede mostrar un aviso."
              : ""}
          </p>
        )}
        {(error || s.error) && <p role="alert">{error || s.error}</p>}
        <div className="line">
          {s.phase === "available" && (
            <button className="primary" onClick={() => void run("download")}>
              <Download aria-hidden />
              Descargar actualización
            </button>
          )}
          {s.phase === "ready" && (
            <button
              className="primary"
              disabled={blocked}
              onClick={() => void run("install")}
            >
              <ShieldCheck aria-hidden />
              Instalar actualización
            </button>
          )}
          {s.phase === "downloading" ? (
            <button onClick={() => void run("cancel")}>
              Cancelar descarga
            </button>
          ) : (
            <button
              className={s.version ? "" : "primary"}
              disabled={active}
              onClick={() => void run("check")}
            >
              <RefreshCw aria-hidden />
              Buscar actualizaciones
            </button>
          )}
        </div>
      </section>
      <p className="subtle">
        GitHub Releases · Serguiales16/plane-desktop · Incluye versiones alfa.
      </p>
    </fieldset>
  );
}
