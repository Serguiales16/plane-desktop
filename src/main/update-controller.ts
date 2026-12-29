import { app, dialog, shell, type BrowserWindow } from "electron";
import { join } from "node:path";
import type { UpdateAction, UpdateStatus } from "../shared/types";
import {
  repo,
  UpdateError,
  checkRelease,
  downloadRelease,
  verifyFile,
  type Candidate,
} from "./updates";

export function updateController(local: BrowserWindow, busy: () => boolean) {
  const current = app.getVersion(),
    dir = join(app.getPath("userData"), "updates");
  // Compile-time channel: never hand a local build to the NSIS updater, even via IPC.
  if (process.env.PLANE_BUILD_CHANNEL === "local") {
    return async (_action: UpdateAction): Promise<UpdateStatus> => ({
      current, phase: "idle", localBuild: true,
    });
  }
  let state: UpdateStatus = { current, phase: "idle" };
  let candidate: Candidate | undefined,
    path: string | undefined,
    abort: AbortController | undefined,
    locked = false;
  return async function update(action: UpdateAction): Promise<UpdateStatus> {
    if (action === "status") return state;
    if (action === "cancel") {
      abort?.abort();
      return state;
    }
    if (locked) return state;
    locked = true;
    try {
      if (action === "releases") {
        await shell.openExternal(`https://github.com/${repo}/releases`);
        return state;
      }
      if (action === "check") {
        path = undefined;
        candidate = undefined;
        state = { current, phase: "idle" };
      }
      state.error = undefined;
      if (action === "check") {
        state.phase = "checking";
        candidate = await checkRelease(current);
        state = {
          current,
          phase: candidate ? "available" : "current",
          version: candidate?.version,
          size: candidate?.installer.size,
          unsigned: candidate?.unsigned,
        };
      } else if (
        action === "download" &&
        candidate &&
        state.phase === "available"
      ) {
        state.phase = "downloading";
        state.progress = 0;
        abort = new AbortController();
        path = await downloadRelease(
          candidate,
          dir,
          (n) => {
            state.progress = n;
          },
          abort.signal,
        );
        state.phase = "ready";
      } else if (
        action === "install" &&
        candidate &&
        path &&
        state.phase === "ready"
      ) {
        if (process.platform !== "win32" || !app.isPackaged)
          throw new UpdateError("Instala desde la aplicación de Windows.");
        state.phase = "installing";
        const answer = await dialog.showMessageBox(local, {
          type: "question",
          buttons: ["Cancelar", "Cerrar e instalar"],
          cancelId: 0,
          defaultId: 0,
          message: `¿Instalar Plane Desktop ${candidate.version}?`,
          detail: `Guarda tus cambios. Plane se cerrará para abrir el instalador de GitHub. ${candidate.unsigned ? "Este archivo no está firmado. Windows podría mostrar un aviso." : ""}`,
        });
        if (answer.response !== 1) {
          state.phase = "ready";
          return state;
        }
        const latest = await checkRelease(current);
        if (
          !latest ||
          latest.installer.digest !== candidate.installer.digest ||
          latest.version !== candidate.version ||
          latest.manifest.digest !== candidate.manifest.digest
        ) {
          path = undefined;
          candidate = undefined;
          throw new UpdateError(
            "La versión ha cambiado. Busca actualizaciones de nuevo.",
          );
        }
        const file = path;
        path = undefined;
        await verifyFile(file, candidate.installer);
        path = file;
        if (busy())
          throw new UpdateError(
            "Hay una operación en curso. Espera a que termine antes de instalar.",
          );
        if (await shell.openPath(file))
          throw new UpdateError(
            "Windows no abrió el instalador. Revisa las indicaciones del sistema.",
          );
        app.quit();
      }
    } catch (e) {
      state.phase = path ? "ready" : candidate ? "available" : "idle";
      state.error = abort?.signal.aborted
        ? undefined
        : e instanceof UpdateError
          ? e.message
          : "No se completó la operación. Comprueba la red y el espacio disponible.";
    } finally {
      locked = false;
      abort = undefined;
    }
    return state;
  };
}
