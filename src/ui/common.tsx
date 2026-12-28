import { useEffect, useRef, type ReactNode } from "react";
import { AlertTriangle, X, type LucideIcon } from "lucide-react";
import type { Draft, Project, Row, Snapshot } from "../shared/types";

export const api = window.plane;
export type Page =
  "capture" | "queue" | "search" | "settings" | "offline" | "today";
export type Navigate = (page: Page) => void;
export type Report = (error: unknown) => void;
export type Refresh = () => Promise<Snapshot>;
export const message = (error: unknown) =>
  error instanceof Error
    ? error.message.replace(
        /^Error invoking remote method '[^']+': (Error: )?/,
        "",
      )
    : "No se pudo completar la acción.";
export const when = (time: number) =>
  new Date(time).toLocaleString("es-ES", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
export const shortcut = (key?: string) =>
  key
    ?.replace(/CommandOrControl|Control/g, "Ctrl")
    .replace("Space", "Espacio")
    .replaceAll("+", " + ");
export const status = (row: Row) =>
  ({
    pending: "Guardada en este equipo",
    sending: "Enviando…",
    login: "Inicia sesión",
    attachment:
      row.draft.module && !row.moduleDone
        ? "Módulo pendiente"
        : "Adjunto pendiente",
    uncertain: "Resultado incierto",
    error: "Error · Revisar",
    done: `Creada en Plane · ${row.remote?.key || row.remote?.id || ""}`,
  })[row.status];

export function validate(draft: Draft, project?: Project) {
  const next = { ...draft };
  const lost: string[] = [];
  if (next.state && !project?.states.some((v) => v.id === next.state)) {
    delete next.state;
    lost.push("estado");
  }
  if (next.module && !project?.modules.some((v) => v.id === next.module)) {
    delete next.module;
    lost.push("módulo");
  }
  if (next.assignee && !project?.members.some((v) => v.id === next.assignee)) {
    delete next.assignee;
    lost.push("responsable");
  }
  if (next.labels?.length) {
    next.labels = next.labels.filter((id) =>
      project?.labels.some((v) => v.id === id),
    );
    if (next.labels.length !== draft.labels?.length) lost.push("etiquetas");
  }
  return { next, lost };
}

export function Tool({
  icon: Icon,
  label,
  hotkey,
  action,
  active,
  children,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  hotkey?: string;
  action: () => void;
  active?: boolean;
  children?: ReactNode;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      title={hotkey ? `${label} · ${shortcut(hotkey)}` : label}
      aria-label={label}
      disabled={disabled}
      className="tool"
      aria-pressed={active}
      onClick={action}
    >
      <Icon />
      {children}
    </button>
  );
}

export function Notice({
  children,
  close,
  alert = false,
}: {
  children: ReactNode;
  close?: () => void;
  alert?: boolean;
}) {
  return (
    <div
      className={`notice ${alert ? "warning" : ""}`}
      role={alert ? "alert" : "status"}
    >
      {alert && <AlertTriangle />}
      <div className="grow">{children}</div>
      {close && <Tool icon={X} label="Descartar aviso" action={close} />}
    </div>
  );
}

export function Modal({
  title,
  children,
  close,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <header className="line">
        <h2 className="grow">{title}</h2>
        <Tool icon={X} label="Cerrar diálogo" action={close} />
      </header>
      {children}
    </dialog>
  );
}

export function Confirm({
  title,
  children,
  confirm,
  close,
  label,
}: {
  title: string;
  children: ReactNode;
  confirm: () => void;
  close: () => void;
  label: string;
}) {
  return (
    <Modal title={title} close={close}>
      <p>{children}</p>
      <div className="line end">
        <button className="outline" onClick={close}>
          Cancelar
        </button>
        <button className="danger" onClick={confirm}>
          {label}
        </button>
      </div>
    </Modal>
  );
}
