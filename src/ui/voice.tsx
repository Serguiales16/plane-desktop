import { useEffect, useRef, useState } from "react";
import { Mic, Square, X } from "lucide-react";
import { interpret } from "../shared/interpret";
import { startRecording } from "./record";
import type { Draft, Snapshot } from "../shared/types";
import type { Editor } from "./draft";
import { api, Tool, validate, type Report } from "./common";

type Phase = "idle" | "permission" | "recording" | "transcribing";
type Preview = { text: string; source: Draft; at: Date; ms: number };

export function useVoice(
  snapshot: Snapshot,
  editor: Editor,
  warn: (s: string) => void,
  report: Report,
  focus: () => void,
) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [level, setLevel] = useState(0);
  const [test, setTest] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const active = useRef<Phase>("idle");
  const generation = useRef(0);
  const recorder = useRef<Awaited<ReturnType<typeof startRecording>> | null>(
    null,
  );
  function stage(p: Phase) {
    active.current = p;
    setPhase(p);
  }
  function cancel() {
    generation.current++;
    recorder.current?.cancel();
    recorder.current = null;
    if (active.current === "transcribing") void api.cancelVoice().catch(report);
    stage("idle");
    setLevel(0);
  }
  function apply(result: Preview) {
    if (!result.text.trim()) return;
    const { source, text, at } = result;
    const parsed = interpret(text, source, snapshot.catalog, at);
    const { next, lost } = validate(
      parsed.draft,
      snapshot.catalog[parsed.draft.project],
    );
    const notes = [...parsed.warnings];
    if (next.project !== source.project)
      notes.push(`Destino cambiado a ${next.project}.`);
    if (lost.length) notes.push(`Revisa: ${lost.join(", ")}.`);
    warn(notes.join(" "));
    editor.replace(next);
    setPreview(result);
    focus();
  }
  async function toggle(testDevice?: string) {
    if (active.current === "recording") {
      recorder.current?.stop();
      return;
    }
    if (active.current !== "idle") {
      cancel();
      return;
    }
    const { settings, readyModels } = snapshot;
    const testing = testDevice !== undefined;
    if (!testing && settings.engine!=="openai" && !readyModels.includes(settings.model)) {
      warn(
        "Instala el modelo en Ajustes → Voz para dictar. Puedes seguir escribiendo.",
      );
      focus();
      return;
    }
    const at = new Date();
    const session = ++generation.current;
    setTest(testing);
    stage("permission");
    async function end(samples: Float32Array) {
      if (session !== generation.current) return;
      recorder.current = null;
      setLevel(0);
      if (testing) {
        stage("idle");
        return;
      }
      stage("transcribing");
      const start = performance.now();
      try {
        const text = samples.length ? (await api.voice(samples)).trim() : "";
        if (session !== generation.current) return;
        if (!text)
          warn("No se detectó voz. Prueba de nuevo o escribe la tarea.");
        else
          apply({
            source: editor.current.current,
            text,
            at,
            ms: Math.round(performance.now() - start),
          });
      } catch (error) {
        if (session === generation.current) report(error);
      } finally {
        if (session === generation.current) {
          stage("idle");
          focus();
        }
      }
    }
    try {
      const handle = await startRecording(
        testDevice ?? settings.device,
        testing ? 0 : settings.silence,
        (n) => {
          if (session === generation.current) setLevel(n);
        },
        end,
      );
      if (session !== generation.current) {
        handle.cancel();
        return;
      }
      recorder.current = handle;
      stage("recording");
    } catch (error) {
      if (session === generation.current) {
        stage("idle");
        report(error);
        if (!testing) focus();
      }
    }
  }
  useEffect(() => {
    const hide = () => {
      if (document.hidden && active.current !== "idle") cancel();
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      document.removeEventListener("visibilitychange", hide);
      cancel();
    };
  }, []);
  return {
    online:snapshot.settings.engine==="openai",
    phase,
    test,
    level,
    active,
    preview,
    apply,
    setPreview,
    cancel,
    toggle,
    busy: phase !== "idle",
  };
}
export type Voice = ReturnType<typeof useVoice>;

export function VoiceBar({ voice }: { voice: Voice }) {
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (voice.phase !== "recording") return;
    const start = Date.now();
    const clock = window.setInterval(
      () => setSeconds(Math.floor((Date.now() - start) / 1000)),
      250,
    );
    return () => clearInterval(clock);
  }, [voice.phase]);
  return (
    <div className="listening line" role="status">
      <Mic />
      {voice.phase === "permission" ? (
        "Esperando permiso…"
      ) : voice.phase === "transcribing" ? (
        voice.online?"Transcribiendo con OpenAI vía REMI…":"Transcribiendo en este equipo…"
      ) : (
        <>
          {voice.test ? "Prueba de nivel" : voice.online?"Escuchando · OpenAI vía REMI":"Escuchando"} ·{" "}
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
          <meter
            aria-label="Nivel de micrófono"
            min={0}
            max={1}
            value={voice.level}
          />
        </>
      )}
      <span className="grow" />
      {voice.phase === "recording" && (
        <button className="outline" onClick={() => void voice.toggle()}>
          <Square /> Detener
        </button>
      )}
      <Tool
        icon={X}
        label="Cancelar y descartar audio"
        hotkey="Esc"
        action={voice.cancel}
      />
    </div>
  );
}
