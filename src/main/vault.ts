import { DatabaseSync } from "node:sqlite";
import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  createHash,
} from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Settings, Row, Draft, User } from "../shared/types.ts";
export function profileId(s: Settings) {
  return createHash("sha256")
    .update(JSON.stringify([s.origin, s.workspace, s.profile]))
    .digest("hex");
}
type Protection = {
  isEncryptionAvailable(): boolean;
  encryptString(s: string): Buffer;
  decryptString(s: Buffer): string;
};
export function master(dir: string, protection: Protection) {
  if (!protection.isEncryptionAvailable())
    throw Error("Se requiere almacenamiento seguro del sistema");
  const file = join(dir, "key.protected");
  if (!existsSync(file)) {
    if (existsSync(join(dir, "local.sqlite")))
      throw Error("Falta la clave protegida de la base local");
    writeFileSync(
      file,
      protection.encryptString(randomBytes(32).toString("base64")),
      { flag: "wx", mode: 0o600, flush: true },
    );
  }
  const key = Buffer.from(
    protection.decryptString(readFileSync(file)),
    "base64",
  );
  if (key.length !== 32) throw Error("Clave no válida");
  return key;
}
export class Vault {
  private db: DatabaseSync;
  private key: Buffer;
  constructor(file: string, key: Buffer) {
    this.key = key;
    this.db = new DatabaseSync(file);
    this.db.exec(
      "PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=3000; PRAGMA secure_delete=ON; PRAGMA temp_store=MEMORY;",
    );
    const version = this.db.prepare("PRAGMA user_version").get()!.user_version;
    if (version === 0)
      this.db.exec(
        "BEGIN IMMEDIATE;CREATE TABLE vault(scope TEXT NOT NULL,slot TEXT NOT NULL,body BLOB NOT NULL,PRIMARY KEY(scope,slot)); PRAGMA user_version=1; COMMIT;",
      );
    else if (version !== 1) throw Error("Versión local incompatible");
  }
  private aad(scope: string, slot: string) {
    return Buffer.from(JSON.stringify([1, scope, slot]));
  }
  get<T>(scope: string, slot: string): T | undefined {
    const row = this.db
      .prepare("SELECT body FROM vault WHERE scope=? AND slot=?")
      .get(scope, slot);
    if (!row) return;
    const b = Buffer.from(row.body as Uint8Array);
    const d = createDecipheriv("aes-256-gcm", this.key, b.subarray(0, 12));
    d.setAAD(this.aad(scope, slot));
    d.setAuthTag(b.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([d.update(b.subarray(28)), d.final()]).toString(),
    ) as T;
  }
  put(scope: string, slot: string, value: unknown) {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.key, iv);
    c.setAAD(this.aad(scope, slot));
    const body = Buffer.concat([c.update(JSON.stringify(value)), c.final()]);
    this.db
      .prepare("INSERT OR REPLACE INTO vault(scope,slot,body) VALUES(?,?,?)")
      .run(scope, slot, Buffer.concat([iv, c.getAuthTag(), body]));
  }
  remove(scope: string, slot: string) {
    this.db
      .prepare("DELETE FROM vault WHERE scope=? AND slot=?")
      .run(scope, slot);
  }
  rows(scope: string) {
    return this.db
      .prepare("SELECT slot FROM vault WHERE scope=? AND slot LIKE 'op:%'")
      .all(scope)
      .map((r) => this.get<Row>(scope, String(r.slot))!)
      .sort((a, b) => a.created - b.created);
  }
  linkAccount(profile: string, who: User) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const previous = this.get<User>(profile, "user");
      if (previous && previous.id !== who.id) throw Error("Perfil de otra cuenta");
      if (!previous) {
        const source = profile + ":unlinked", target = profile + ":" + who.id;
        const draft = this.get<Draft>(source, "draft");
        if (draft) {
          if (this.get(target, "draft")) throw Error("Conflicto de borradores");
          this.put(target, "draft", draft);
          this.remove(source, "draft");
        }
      }
      this.put(profile, "user", who);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  enqueue(scope: string, id: string, draft: Draft, projectId: string) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      if (!this.get(scope, "op:" + id)) {
        this.put(scope, "op:" + id, {
          id,
          draft,
          projectId,
          status: "pending",
          created: Date.now(),
        } satisfies Row);
        this.remove(scope, "draft");
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }
  close() {
    this.db.close();
  }
}
