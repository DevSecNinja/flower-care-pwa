import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { makeIcon } from "./icons.js";

export async function buildShell(
  root = new URL("../dist/", import.meta.url),
  {
    commit = process.env.APP_COMMIT_SHA ?? process.env.CF_PAGES_COMMIT_SHA,
    templatePath = new URL("./sw-template.js", import.meta.url),
  } = {},
) {
  if (commit !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
    throw new Error("The build commit must be a full Git commit SHA.");
  const index = new URL("index.html", root);
  const document = await readFile(index, "utf8");
  if (!document.includes("__APP_COMMIT_SHA__")) throw new Error("The app's build commit marker is missing.");
  await writeFile(index, document.replace("__APP_COMMIT_SHA__", commit ?? "local"));
  await writeFile(new URL("icon-192.png", root), makeIcon(192));
  await writeFile(new URL("icon-512.png", root), makeIcon(512));
  await writeFile(new URL("icon-maskable.png", root), makeIcon(512));
  const directory = fileURLToPath(root);
  const entries = await readdir(root, { recursive: true, withFileTypes: true });
  const assets = entries
    .filter((entry) => entry.isFile() && !["index.html", "sw.js", "_headers"].includes(entry.name))
    .map((entry) => `/${relative(directory, join(entry.parentPath, entry.name)).replaceAll("\\", "/")}`)
    .sort();
  const precache = ["/", ...assets];
  const assetPath = (asset) => (asset === "/" ? index : new URL(`.${asset}`, root));
  const integrity = Object.fromEntries(
    await Promise.all(
      precache.map(async (asset) => [
        asset,
        `sha256-${createHash("sha256")
          .update(await readFile(assetPath(asset)))
          .digest("base64")}`,
      ]),
    ),
  );
  const template = await readFile(templatePath, "utf8");
  const hash = createHash("sha256");
  hash.update(template);
  hash.update(await readFile(new URL("_headers", root)));
  for (const asset of precache) {
    hash.update(asset);
    hash.update(await readFile(assetPath(asset)));
  }
  const version = hash.digest("hex").slice(0, 16);
  await writeFile(
    new URL("sw.js", root),
    template
      .replace("__VERSION__", version)
      .replace("__INTEGRITY__", JSON.stringify(integrity))
      .replace('["__ASSETS__"]', JSON.stringify(precache)),
  );
}

if (import.meta.main) await buildShell();
