import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { lstat, open, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import semver from "semver";
import { z } from "zod";

export const repo = "Serguiales16/plane-desktop";
const base = `https://api.github.com/repos/${repo}/releases`;
const asset = z.object({
  id: z.number().int().positive(),
  name: z.string(),
  size: z
    .number()
    .int()
    .positive()
    .max(512 * 1024 * 1024),
  state: z.literal("uploaded"),
  digest: z.string().regex(/^sha256:[0-9a-f]{64}$/),
});
type Asset = z.infer<typeof asset>;
export type Candidate = {
  version: string;
  installer: Asset;
  manifest: Asset;
  unsigned: boolean;
};
export class UpdateError extends Error {}
const integrity = () =>
  new UpdateError(
    "No se pudo verificar el instalador. Vuelve a buscar actualizaciones.",
  );
export function selectRelease(
  input: unknown,
  current: string,
): Candidate | undefined {
  const list = z
    .array(
      z.object({
        draft: z.boolean(),
        tag_name: z.string(),
        assets: z.array(z.unknown()),
      }),
    )
    .parse(input);
  const releases = list
    .filter(
      (r) =>
        !r.draft &&
        r.tag_name.startsWith("v") &&
        semver.valid(r.tag_name.slice(1)) === r.tag_name.slice(1) &&
        semver.gt(r.tag_name.slice(1), current),
    )
    .sort((a, b) => semver.rcompare(a.tag_name.slice(1), b.tag_name.slice(1)));
  if (!releases.length) return;
  const latest = releases[0],
    version = latest.tag_name.slice(1);
  const prefix = `Plane-Desktop-${version}-x64`;
  const valid = latest.assets
    .map((a) => asset.safeParse(a))
    .flatMap((r) => (r.success ? [r.data] : []));
  const installers = valid.filter((a) =>
    [prefix + ".exe", prefix + "-unsigned.exe"].includes(a.name),
  );
  const manifests = valid.filter(
    (a) => a.name === "SHA256SUMS.txt" && a.size <= 4096,
  );
  if (installers.length !== 1 || manifests.length !== 1) throw integrity();
  return {
    version,
    installer: installers[0],
    manifest: manifests[0],
    unsigned: installers[0].name.endsWith("-unsigned.exe"),
  };
}
async function request(signal: AbortSignal, id?: number) {
  const res = await fetch(base + (id ? `/assets/${id}` : "?per_page=100"), {
    headers: {
      "User-Agent": "Plane-Desktop",
      Accept: id ? "application/octet-stream" : "application/vnd.github+json",
    },
    redirect: "manual",
    signal,
  });
  if ([401, 403, 404].includes(res.status))
    throw new UpdateError(
      "GitHub no permite consultar las versiones ahora. Inténtalo más tarde.",
    );
  if (id && res.status === 302) {
    const cdn = new URL(res.headers.get("location") ?? "");
    if (
      cdn.protocol !== "https:" ||
      cdn.port ||
      cdn.username ||
      cdn.password ||
      ![
        "release-assets.githubusercontent.com",
        "objects.githubusercontent.com",
        "github-releases.githubusercontent.com",
      ].includes(cdn.hostname)
    )
      throw integrity();
    const file = await fetch(cdn, { redirect: "error", signal });
    if (file.status !== 200) throw integrity();
    return file;
  }
  if (res.status !== 200)
    throw new UpdateError("GitHub no está disponible. Inténtalo más tarde.");
  return res;
}
export async function checkRelease(current: string) {
  return selectRelease(
    await (await request(AbortSignal.timeout(20000))).json(),
    current,
  );
}
async function receive(
  file: Asset,
  signal: AbortSignal,
  write: (data: Uint8Array) => Promise<void>,
) {
  const body = (await request(signal, file.id)).body;
  if (!body) throw integrity();
  const reader = body.getReader(),
    hash = createHash("sha256");
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > file.size) throw integrity();
      hash.update(value);
      await write(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  if (bytes !== file.size || `sha256:${hash.digest("hex")}` !== file.digest)
    throw integrity();
}
export async function verifyFile(path: string, installer: Asset) {
  const stats = await lstat(path);
  if (!stats.isFile() || stats.size !== installer.size) throw integrity();
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  if (`sha256:${hash.digest("hex")}` !== installer.digest) throw integrity();
}
export async function downloadRelease(
  c: Candidate,
  dir: string,
  progress: (percent: number) => void,
  abort: AbortSignal,
) {
  const signal = AbortSignal.any([abort, AbortSignal.timeout(600000)]);
  const { installer, manifest } = c;
  const chunks: Buffer[] = [];
  await receive(manifest, signal, async (chunk) => {
    chunks.push(Buffer.from(chunk));
  });
  if (
    Buffer.concat(chunks).toString("utf8").trim() !==
    `${installer.digest.slice(7)}  ${installer.name}`
  )
    throw integrity();
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const path = join(dir, installer.name),
    tmp = join(dir, randomUUID() + ".part");
  let written = 0;
  try {
    const handle = await open(tmp, "wx", 0o600);
    try {
      await receive(installer, signal, async (chunk) => {
        await handle.writeFile(chunk);
        written += chunk.length;
        progress(Math.min(99, Math.floor((written * 100) / installer.size)));
      });
      await handle.sync();
    } finally {
      await handle.close();
    }
    signal.throwIfAborted();
    await verifyFile(tmp, installer);
    if (process.platform === "win32")
      await writeFile(
        tmp + ":Zone.Identifier",
        `[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://github.com/${repo}/releases/download/v${c.version}/${installer.name}\r\n`,
      );
    signal.throwIfAborted();
    await rename(tmp, path);
    progress(100);
    return path;
  } catch (e) {
    await rm(tmp, { force: true });
    throw e;
  }
}
