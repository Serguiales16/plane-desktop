import { useEffect, useRef, useState } from "react";
import type { Destination, Draft, Snapshot } from "../shared/types";
import { api, type Report } from "./common";

const empty = (project: Destination): Draft => ({
  title: "",
  description: "",
  priority: "none",
  project,
});

// Only one writer. Flush the newest version before hiding, switching profiles or submitting.
export function useDraft(snapshot: Snapshot, report: Report) {
  const home = snapshot.settings.defaultProject;
  const [draft, setDraft] = useState(snapshot.draft ?? empty(home));
  const [state, setState] = useState<"clean" | "dirty" | "saved" | "failed">(
    snapshot.draft ? "saved" : "clean",
  );
  const current = useRef(draft);
  const revision = useRef(0);
  const persisted = useRef(0);
  const timer = useRef<number | undefined>(undefined);
  const tail = useRef(Promise.resolve());
  const id = useRef<string | undefined>(undefined);
  const isEmpty = (item: Draft) =>
    !item.title &&
    !item.description &&
    !item.date &&
    !item.files?.length &&
    !item.state &&
    !item.labels?.length &&
    !item.module &&
    !item.assignee &&
    item.priority === "none" &&
    item.project === home;

  function flush() {
    clearTimeout(timer.current);
    const write = tail.current
      .catch(() => {})
      .then(async () => {
        const n = revision.current;
        if (persisted.current === n) return;
        const item = isEmpty(current.current) ? null : current.current;
        try {
          await api.save(item);
          persisted.current = n;
          if (n === revision.current) setState(item ? "saved" : "clean");
        } catch (error) {
          if (n === revision.current) setState("failed");
          throw error;
        }
      });
    tail.current = write;
    return write;
  }
  function replace(next: Draft) {
    current.current = next;
    revision.current++;
    id.current = undefined;
    setDraft(next);
    setState("dirty");
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush().catch(report), 180);
  }
  function update(patch: Partial<Draft>) {
    replace({ ...current.current, ...patch });
  }
  function clear() {
    replace(empty(home));
    return flush();
  }
  async function submit() {
    await flush();
    const op = (id.current ??= crypto.randomUUID());
    await api.submit(
      { ...current.current, title: current.current.title.trim() },
      op,
    );
    // submit commits the row and removes its draft in the same transaction.
    id.current = undefined;
    current.current = empty(home);
    setDraft(current.current);
    setState("clean");
    return op;
  }
  useEffect(() => {
    if (state === "clean") {
      current.current = empty(home);
      setDraft(current.current);
    }
  }, [home]);
  useEffect(() => {
    function hidden() {
      if (document.hidden && persisted.current !== revision.current)
        void flush().catch(report);
    }
    document.addEventListener("visibilitychange", hidden);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, []);
  return { draft, current, state, replace, update, clear, submit, flush };
}
export type Editor = ReturnType<typeof useDraft>;
