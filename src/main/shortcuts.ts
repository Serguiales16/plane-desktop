import { shortcut } from "./validate.ts";

export type Registry = {
  isRegistered(key: string): boolean;
  register(key: string, callback: () => void): boolean;
  unregister(key: string): void;
};

// Keep the requested combination separate from what Windows granted this session.
export function bindShortcuts(
  keys: Record<string, string>,
  bindings: Map<string, string>,
  registry: Registry,
  fire: (action: string) => void,
) {
  const errors: string[] = [];
  for (const [action, key] of Object.entries(keys)) {
    const old = bindings.get(action);
    if (!key) {
      if (old) registry.unregister(old);
      bindings.delete(action);
      continue;
    }
    function tryKey(candidate: string) {
      try {
        if (!shortcut(candidate)) return false;
        if (registry.isRegistered(candidate)) return candidate === old;
        return registry.register(candidate, () => fire(action));
      } catch {
        return false;
      }
    }
    let actual = tryKey(key) ? key : undefined;
    if (!actual && old && old !== key && tryKey(old)) actual = old;
    const fallback = "Ctrl+Alt+Space";
    if (
      !actual &&
      action === "capture" &&
      key === "Alt+Space" &&
      !Object.values(keys).includes(fallback) &&
      tryKey(fallback)
    )
      actual = fallback;
    if (actual !== key)
      errors.push(
        `Atajo no disponible: ${key.replace("Space", "Espacio")}. ${actual ? "Activo: " + actual.replace("Space", "Espacio") + "." : "Elige otra combinación en Atajos."}`,
      );
    if (old && old !== actual && registry.isRegistered(old))
      registry.unregister(old);
    if (actual) bindings.set(action, actual);
    else bindings.delete(action);
  }
  return errors;
}
