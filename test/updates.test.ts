import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  selectRelease,
  downloadRelease,
  verifyFile,
  checkRelease,
} from "../src/main/updates.ts";
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const asset = (id: number, name: string, s: string) => ({
  id,
  name,
  state: "uploaded",
  size: s.length,
  digest: "sha256:" + digest(s),
});
const file = "Plane-Desktop-0.1.0-alpha.10-x64-unsigned.exe",
  body = "sample",
  manifest = `${digest(body)}  ${file}\n`;
const release = {
  draft: false,
  tag_name: "v0.1.0-alpha.10",
  assets: [asset(1, file, body), asset(2, "SHA256SUMS.txt", manifest)],
};
const candidate = selectRelease([release], "0.1.0-alpha.9")!;
test("Orden SemVer, sin borradores, retrocesos ni actualizaciones ambiguas", () => {
  assert.equal(candidate.version, "0.1.0-alpha.10");
  assert.equal(selectRelease([release], "0.1.0"), undefined);
  assert.equal(
    selectRelease([{ ...release, draft: true }], "0.0.1"),
    undefined,
  );
  assert.throws(() =>
    selectRelease(
      [{ ...release, assets: release.assets.slice(0, 1) }],
      "0.0.1",
    ),
  );
});
test("Busca sin credenciales en el repositorio fijo y rechaza redirecciones ajenas", async (t) => {
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    assert.equal(new Headers(opts.headers).has("Authorization"), false);
    assert.match(
      url,
      /^https:\/\/api.github.com\/repos\/Serguiales16\/plane-desktop\/releases/,
    );
    return url.includes("per_page")
      ? Response.json([release])
      : Response.redirect("https://example.org/", 302);
  });
  assert.deepEqual(await checkRelease("0.1.0-alpha.9"), candidate);
  await assert.rejects(
    downloadRelease(
      candidate,
      tmpdir(),
      () => {},
      new AbortController().signal,
    ),
    /verificar/,
  );
});
test("Valida los dos SHA-256, comprueba de nuevo antes de instalar y elimina descargas corruptas", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "plane-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  let source = body;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string) => new Response(url.endsWith("/2") ? manifest : source),
  );
  let percent = 0;
  const get = () =>
    downloadRelease(
      candidate,
      dir,
      (n) => (percent = n),
      new AbortController().signal,
    );
  const path = await get();
  assert.equal(percent, 100);
  await verifyFile(path, candidate.installer);
  source = "broken";
  await writeFile(path, source);
  await assert.rejects(verifyFile(path, candidate.installer));
  await assert.rejects(get());
  assert.deepEqual(await readdir(dir), [file]);
});
