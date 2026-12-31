import { createHash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { makeIcon } from "./icons.js";

const root = new URL("../dist/", import.meta.url);
await writeFile(new URL("icon-192.png", root), makeIcon(192));
await writeFile(new URL("icon-512.png", root), makeIcon(512));
await writeFile(new URL("icon-maskable.png", root), makeIcon(512));
const directory = fileURLToPath(root);
const entries = await readdir(root, { recursive: true, withFileTypes: true });
const assets = entries
  .filter((entry) => entry.isFile() && !["sw.js", "_headers"].includes(entry.name))
  .map((entry) => `/${relative(directory, join(entry.parentPath, entry.name)).replaceAll("\\", "/")}`)
  .sort();
const hash = createHash("sha256");
for (const asset of assets) hash.update(await readFile(new URL(`.${asset}`, root)));
const version = hash.digest("hex").slice(0, 16);
const template = await readFile(new URL("./sw-template.js", import.meta.url), "utf8");
await writeFile(
  new URL("sw.js", root),
  template.replace("__VERSION__", version).replace('["__ASSETS__"]', JSON.stringify(["/", ...assets])),
);
