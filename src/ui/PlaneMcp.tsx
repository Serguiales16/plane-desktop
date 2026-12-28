import { useEffect, useRef, useState } from "react";
import { Check, Plug, RefreshCw, Trash2 } from "lucide-react";
import type { McpResult, McpRequest, Snapshot } from "../shared/types";
import { api, Confirm, Notice } from "./common";

const errors: Record<NonNullable<McpResult["error"]>, string> = {
  format:
    "Formato incorrecto. Pega una línea JSON con solo CF-Access-Client-Id y CF-Access-Client-Secret.",
  access:
    "Cloudflare Access rechazó la conexión. Comprueba el token y su caducidad.",
  identity: "Plane no ha vinculado esta identidad de servicio a una cuenta.",
  permission: "La identidad está desactivada o no tiene permisos en Plane.",
  network:
    "No se pudo contactar con el servidor. Vuelve a intentarlo más tarde.",
  protocol: "El servidor no devolvió una respuesta MCP válida.",
  profile: "Comprueba la cuenta y el perfil activo antes de continuar.",
  storage: "No se pudo acceder al almacén seguro de este equipo.",
  busy: "Hay otra comprobación en curso. Inténtalo de nuevo en unos segundos.",
};

export function PlaneMcp({
  snapshot,
  pendingProfile,
}: {
  snapshot: Snapshot;
  pendingProfile: boolean;
}) {
  const field = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<McpResult>();
  const [typed, setTyped] = useState(false);
  const [confirm, ask] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, fail] = useState<McpResult["error"]>();
  const [message, show] = useState("");
  useEffect(() => {
    void api
      .mcp({ action: "status" })
      .then(setStatus)
      .catch(() => setStatus({ error: "storage" }));
  }, []);
  const saved = status?.saved;
  const disabled = pendingProfile || busy || !status?.scope;
  async function run(action: Exclude<McpRequest["action"], "status">) {
    const scope = status?.scope;
    if (!scope || disabled || !field.current) return;
    ask(false);
    fail(undefined);
    setBusy(true);
    try {
      const token = field.current.value;
      if (action !== "delete" && token.length > 16384) return fail("format");
      const result = await api.mcp(
        action === "delete"
          ? { action, scope }
          : action === "test" && !token
            ? { action, scope }
            : { action, scope, token },
      );
      if (result.error) return fail(result.error);
      setStatus({ ...status, saved: result.saved });
      if (action !== "test") {
        if (field.current) field.current.value = "";
        setTyped(false);
      }
      show(
        action === "test"
          ? "Conexión MCP verificada."
          : action === "delete"
            ? "Copia local eliminada."
            : "Conexión verificada. Token guardado en este perfil.",
      );
    } catch {
      fail("storage");
    } finally {
      setBusy(false);
    }
  }
  const problem = error ?? status?.error;
  return (
    <fieldset className="mcp" aria-busy={busy}>
      <h2>Plane MCP</h2>
      <p>
        Opcional · {snapshot.settings.profile} ·{" "}
        {snapshot.user?.name ?? "Sin cuenta vinculada"}. No cambia la captura ni
        la sesión del tablero.
      </p>
      {status?.endpoint && (
        <div className="update-card">
          <strong>URL de Plane MCP</strong>
          <code>{status.endpoint}</code>
        </div>
      )}
      <label className="field">
        Token de Cloudflare Access
        <input
          ref={field}
          type="password"
          autoComplete="off"
          spellCheck={false}
          autoCapitalize="none"
          disabled={disabled}
          aria-invalid={error === "format"}
          aria-describedby="mcp-help"
          placeholder={
            saved
              ? "Pega otro token para sustituir el guardado"
              : "Pega el JSON en una sola línea"
          }
          onPaste={(e) => {
            // Single-line inputs silently strip CR/LF; never repair malformed credentials.
            if (
              /[\r\n\u2028\u2029]/.test(e.clipboardData.getData("text/plain"))
            ) {
              e.preventDefault();
              e.currentTarget.value = "";
              setTyped(false);
              fail("format");
            }
          }}
          onChange={(e) => {
            setTyped(!!e.target.value);
            fail(undefined);
            show("");
          }}
        />
      </label>
      <p id="mcp-help">
        {saved
          ? "Hay un token guardado. Deja el campo vacío para probarlo."
          : "La prueba no guarda el token ni modifica tareas."}
      </p>
      <div className="line wrap">
        <button
          className="outline"
          disabled={disabled || (!typed && !saved)}
          onClick={() => void run("test")}
        >
          <Plug />
          Probar conexión
        </button>
        <button
          className="primary"
          disabled={disabled || !typed || !!saved}
          onClick={() => void run("save")}
        >
          <Check />
          Guardar
        </button>
        <button
          className="outline"
          disabled={disabled || !typed || !saved}
          onClick={() => void run("replace")}
        >
          <RefreshCw />
          Sustituir
        </button>
        <button
          className="danger"
          disabled={disabled || !saved}
          onClick={() => ask(true)}
        >
          <Trash2 />
          Eliminar
        </button>
      </div>
      {pendingProfile ? (
        <Notice alert>Guarda primero los cambios del perfil en Cuenta.</Notice>
      ) : !status ? (
        <Notice>Consultando el perfil…</Notice>
      ) : status.error === "profile" ? (
        <Notice alert>
          {status.endpoint
            ? "Inicia sesión en Cuenta para vincular este perfil."
            : "Este espacio no tiene un servidor MCP configurado."}
        </Notice>
      ) : problem ? (
        <Notice alert>{errors[problem]}</Notice>
      ) : (
        <Notice>
          {busy
            ? "Comprobando…"
            : message ||
              (saved
                ? "Token guardado. Conexión sin comprobar."
                : "Sin configurar")}
        </Notice>
      )}
      {confirm && (
        <Confirm
          close={() => ask(false)}
          title="¿Eliminar el token de este perfil?"
          label="Eliminar"
          confirm={() => void run("delete")}
        >
          Solo se borrará la copia de este perfil en este equipo. No se revocará
          el token en Cloudflare Access.
        </Confirm>
      )}
    </fieldset>
  );
}
