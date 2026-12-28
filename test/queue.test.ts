import { test } from "node:test";
import assert from "node:assert/strict";
import { Vault, master } from "../src/main/vault.ts";
import { deliver, type Job } from "../src/main/queue.ts";
import { draft, shortcut } from "../src/main/validate.ts";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const d = {
  title: "Synthetic sample 9db543",
  priority: "none",
  project: "Personal",
  description: "",
} as const;
const p = {
  id: "a",
  identifier: "PER",
  name: "Personal",
  states: [],
  members: [],
  labels: [],
  modules: [],
};
const r: Job = {
  id: "unique",
  projectId: "a",
  status: "pending",
  created: 1,
  draft: d,
};
const hit = {
  id: "success",
  key: "PER-1",
  title: d.title,
  project: "Personal",
  url: "https://example.invalid",
} as const;
const api = {
  create: async () => hit,
  reconcile: async () => undefined,
  addModule: async () => {},
  attach: async () => {},
};
test("SQLite: reinicio, no duplicación por UUID, separación y cifrado", () => {
  const dir = mkdtempSync(join(tmpdir(), "queue-")),
    file = join(dir, "local.sqlite"),
    key = randomBytes(32);
  let db = new Vault(file, key);
  db.put("a", "draft", d);
  assert.equal(db.rows("a").length, 0);
  db.enqueue("a", "id", d, "a");
  db.enqueue("a", "id", d, "a");
  db.close();
  assert(!readFileSync(file).includes(d.title));
  db = new Vault(file, key);
  assert.equal(db.rows("b").length, 0);
  assert.equal(db.rows("a").length, 1);
  assert.equal(db.rows("a")[0].draft.title, d.title);
  assert.equal(db.get("a", "draft"), undefined);
  db.close();
  db = new Vault(file, randomBytes(32));
  assert.throws(() => db.rows("a"));
  db.close();
  rmSync(dir, { recursive: true });
});
test("Sin almacenamiento protegido no hay clave de reserva", () => {
  assert.throws(() =>
    master("", {
      isEncryptionAvailable: () => false,
      encryptString: () => Buffer.of(1),
      decryptString: () => "",
    }),
  );
});
test("Reconciliación tras perder respuesta, sin doble escritura", async () => {
  let row = r,
    creates = 0;
  const io = {
    ...api,
    create: async () => {
      creates++;
      throw Error();
    },
    reconcile: async () => hit,
  };
  await deliver(row, p, io, (x) => (row = x));
  assert.equal(row.status, "uncertain");
  await deliver(row, p, io, (x) => (row = x));
  assert.equal(row.status, "done");
  assert.equal(creates, 1);
});
test("Cierre justo después de enviar no repite POST ni deduce por título", async () => {
  let row: Job = { ...r, flight: "task", status: "sending" };
  await deliver(row, p, api, (x) => (row = x));
  assert.equal(row.status, "uncertain");
});
test("Fallo en adjunto: se conserva el ID y no se repite el alta", async () => {
  let row: Job = {
    ...r,
    draft: {
      ...d,
      files: [{ name: "a.txt", mime: "text/plain", data: "YQ==" }],
    },
  };
  let posts = 0;
  const io = {
    ...api,
    create: async () => {
      posts++;
      return hit;
    },
    attach: async () => {
      throw { kind: "retry", retryMs: 45000 };
    },
  };
  await deliver(row, p, io, (x) => (row = x));
  assert.equal(row.status, "attachment");
  assert.ok(row.next! > Date.now() + 40000);
  await deliver(row, p, { ...io, attach: api.attach }, (x) => (row = x));
  assert.equal(posts, 1);
  assert.equal(row.status, "done");
  assert(!row.draft.files?.length);
});
test("No hay envío si falla la escritura previa o cambia el proyecto", async () => {
  let posts = 0;
  const io = {
    ...api,
    create: async () => {
      posts++;
      return hit;
    },
  };
  await assert.rejects(
    deliver(r, p, io, () => {
      throw Error("ENOSPC");
    }),
  );
  await deliver(r, undefined, io, () => {});
  await deliver(r, { ...p, id: "otro" }, io, () => {});
  assert.equal(posts, 0);
});
test("IPC rechaza campos ajenos, fechas inválidas y atajos de escritura simple", () => {
  assert(!draft.safeParse({ ...d, date: "2026-02-31" }).success);
  assert(!draft.safeParse({ ...d, token: "x" }).success);
  assert(!shortcut("V"));
  assert(shortcut("Ctrl+Alt+V"));
});

test('Vincular conserva el borrador y no permite reutilizar la cola con otra identidad',()=>{
 const vault=new Vault(':memory:',randomBytes(32));try{
 vault.put('local:unlinked','draft',d)
 vault.linkAccount('local',{id:'uno',name:'Prueba'})
 assert.deepEqual(vault.get('local:uno','draft'),d)
 assert.equal(vault.get('local:unlinked','draft'),undefined)
 assert.throws(()=>vault.linkAccount('local',{id:'dos',name:'Otra'}))
 assert.deepEqual(vault.get('local:uno','draft'),d)
 assert.equal(vault.get('local:dos','draft'),undefined)
 }finally{vault.close()}
})
