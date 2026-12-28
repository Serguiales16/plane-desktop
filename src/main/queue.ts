import type { Row, Project } from "../shared/types.ts";
import type { Plane } from "./plane.ts";
type Client = Pick<Plane, "create" | "reconcile" | "attach" | "addModule">;
// A write-ahead mark is durable before *each* request. Never repeat an unknown POST.
export type Job = Row & {
  flight?: "task" | "file" | "module";
  ambiguous?: boolean;
};
export async function deliver(
  source: Job,
  project: Project | undefined,
  api: Client,
  persist: (r: Job) => void,
) {
  const r = structuredClone(source);
  function commit(change: Partial<Job>) {
    Object.assign(r, change);
    persist(structuredClone(r));
  }
  if (!project || r.projectId !== project.id) {
    commit({
      status: "error",
      message: "El destino ha cambiado. Revisa el proyecto.",
    });
    return;
  }
  const d = r.draft;
  if (
    (d.state && !project.states.some((x) => x.id === d.state)) ||
    d.labels?.some((id) => !project.labels.some((x) => x.id === id)) ||
    (d.module && !project.modules.some((x) => x.id === d.module)) ||
    (d.assignee && !project.members.some((x) => x.id === d.assignee))
  ) {
    commit({
      status: "error",
      message: "Propiedades no disponibles en este proyecto.",
    });
    return;
  }
  const uncertain = (part: string) =>
    commit({
      status: "uncertain",
      message: `Resultado incierto (${part}). Revisa Plane antes de intervenir.`,
      ambiguous: true,
    });
  try {
    if (r.flight === "file" || r.flight === "module") {
      uncertain(r.flight === "file" ? "adjunto" : "módulo");
      return;
    }
    if (!r.remote) {
      const check =
        r.flight === "task" ||
        r.ambiguous ||
        r.status === "uncertain" ||
        r.status === "sending";
      commit({ status: "sending", flight: "task", message: undefined });
      const remote = check
        ? await api.reconcile(r, project)
        : await api.create(r, project);
      if (!remote?.id) {
        uncertain("tarea");
        return;
      }
      commit({ remote, flight: undefined, ambiguous: false, attempts: 0 });
    }
    if (d.module && !r.moduleDone) {
      commit({ flight: "module", status: "sending" });
      await api.addModule(r, project);
      commit({ flight: undefined, moduleDone: true });
    }
    for (let i = r.uploaded ?? 0; i < (d.files?.length ?? 0); i++) {
      commit({ flight: "file", status: "sending" });
      await api.attach(r, project, i);
      commit({ flight: undefined, uploaded: i + 1 });
    }
    commit({
      status: "done",
      message: undefined,
      flight: undefined,
      next: undefined,
      draft: { ...d, description: "", files: [] },
    });
  } catch (err) {
    const e = err as { kind?: string; retryMs?: number };
    const attempts = (r.attempts ?? 0) + 1;
    if (e.kind === "retry" && !r.ambiguous) {
      commit({
        status: r.remote ? "attachment" : "pending",
        attempts,
        flight: undefined,
        next:
          Date.now() +
          Math.max(
            e.retryMs ?? 0,
            Math.min(300000, 2000 * 2 ** Math.min(8, attempts)),
          ),
        message: "En espera de conexión o de cuota.",
      });
      return;
    }
    if (e.kind === "login") {
      commit({
        status: "login",
        flight: undefined,
        message: "Inicia sesión en Plane y comprueba la clave.",
      });
      return;
    }
    if (e.kind === "error") {
      commit({
        status: r.remote ? "attachment" : "error",
        flight: undefined,
        next: undefined,
        message: "Revisa permisos, propiedades o archivos.",
      });
      return;
    }
    uncertain(
      r.flight === "file"
        ? "adjunto"
        : r.flight === "module"
          ? "módulo"
          : "tarea",
    );
  }
}
