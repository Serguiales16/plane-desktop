import test from "node:test";
import assert from "node:assert/strict";
import { bindShortcuts } from "../src/main/shortcuts.ts";
function setup() {
  const busy = new Set<string>(),
    bindings = new Map<string, string>(),
    active = new Map<string, () => void>(),
    calls: string[] = [];
  const registry = {
    isRegistered: (k: string) => active.has(k),
    register(k: string, fn: () => void) {
      if (busy.has(k)) return false;
      active.set(k, fn);
      return true;
    },
    unregister(k: string) {
      active.delete(k);
    },
  };
  const keys = { capture: "Alt+Space" };
  return {
    busy,
    bindings,
    active,
    calls,
    keys,
    bind: () => bindShortcuts(keys, bindings, registry, (k) => calls.push(k)),
  };
}
test("Si Windows ocupa Alt+Espacio se activa la alternativa sin perder la preferencia", () => {
  const s = setup();
  s.busy.add("Alt+Space");
  assert.match(s.bind()[0], /Ctrl\+Alt\+Espacio/);
  assert.equal(s.keys.capture, "Alt+Space");
  s.active.get("Ctrl+Alt+Space")!();
  assert.deepEqual(s.calls, ["capture"]);
  s.busy.clear();
  assert.deepEqual(s.bind(), []);
  assert.deepEqual([...s.active.keys()], ["Alt+Space"]);
});
test("Si ambos atajos están ocupados se informa y se puede reintentar", () => {
  const s = setup();
  s.busy.add("Alt+Space");
  s.busy.add("Ctrl+Alt+Space");
  assert.match(s.bind()[0], /Elige otra/);
  assert.equal(s.active.size, 0);
  s.busy.clear();
  s.bind();
  assert.equal(s.active.size, 1);
});
test("Reintento tras reanudar, personalización y desactivación explícita", () => {
  const s = setup();
  s.bind();
  s.active.clear();
  s.bind();
  assert(s.active.has("Alt+Space"));
  s.keys.capture = "Ctrl+Shift+K";
  s.bind();
  assert.deepEqual([...s.active.keys()], ["Ctrl+Shift+K"]);
  s.keys.capture = "";
  s.bind();
  assert.equal(s.active.size, 0);
});
