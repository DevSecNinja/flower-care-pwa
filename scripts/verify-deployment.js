import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

const rawTextElements = new Set([
  "iframe",
  "noembed",
  "noframes",
  "noscript",
  "plaintext",
  "script",
  "style",
  "textarea",
  "title",
  "xmp",
]);

function parseAttributes(tag) {
  const parsed = new Map();
  const name = tag.match(/^<\s*[a-z][a-z0-9:-]*/i);
  let index = name?.[0].length ?? 0;
  while (index < tag.length) {
    while (index < tag.length && (/\s/.test(tag[index]) || tag[index] === "/")) index++;
    if (index >= tag.length || tag[index] === ">") break;
    const start = index;
    while (index < tag.length && !/[\s=/>]/.test(tag[index])) index++;
    if (index === start) {
      index++;
      continue;
    }
    const key = tag.slice(start, index).toLowerCase();
    while (index < tag.length && /\s/.test(tag[index])) index++;
    let value = "";
    if (tag[index] === "=") {
      index++;
      while (index < tag.length && /\s/.test(tag[index])) index++;
      const quote = tag[index] === '"' || tag[index] === "'" ? tag[index++] : undefined;
      const valueStart = index;
      if (quote) {
        while (index < tag.length && tag[index] !== quote) index++;
      } else {
        while (index < tag.length && !/[\s>]/.test(tag[index])) index++;
      }
      value = tag.slice(valueStart, index);
      if (quote && tag[index] === quote) index++;
    }
    if (!parsed.has(key)) parsed.set(key, value);
  }
  return parsed;
}

function tagEnd(html, start) {
  let quote;
  for (let index = start + 1; index < html.length; index++) {
    const character = html[index];
    if (quote) {
      if (character === quote) quote = undefined;
    } else if (character === '"' || character === "'") {
      quote = character;
    } else if (character === ">") {
      return index + 1;
    }
  }
  return html.length;
}

function rawTextEnd(html, start, name) {
  if (name === "plaintext") return html.length;
  const closingTag = new RegExp(`<\\/\\s*${name}\\s*>`, "ig");
  closingTag.lastIndex = start;
  const match = closingTag.exec(html);
  return match ? closingTag.lastIndex : html.length;
}

function elements(html, names) {
  const found = [];
  let index = 0;
  let templateDepth = 0;
  while (index < html.length) {
    const start = html.indexOf("<", index);
    if (start === -1) break;
    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      index = end === -1 ? html.length : end + 3;
      continue;
    }
    const match = html.slice(start).match(/^<\s*(\/?)\s*([a-z][a-z0-9:-]*)/i);
    if (!match) {
      index = start + 1;
      continue;
    }
    const end = tagEnd(html, start);
    if (end === html.length && html[end - 1] !== ">") break;
    const name = match[2].toLowerCase();
    const closing = Boolean(match[1]);
    const tag = html.slice(start, end);
    if (name === "template") {
      templateDepth = closing ? Math.max(0, templateDepth - 1) : templateDepth + 1;
      index = end;
      continue;
    }
    if (templateDepth > 0) {
      index = !closing && rawTextElements.has(name) ? rawTextEnd(html, end, name) : end;
      continue;
    }
    if (closing) {
      index = end;
      continue;
    }
    if (names.has(name)) found.push({ name, attributes: parseAttributes(tag) });
    index = rawTextElements.has(name) ? rawTextEnd(html, end, name) : end;
  }
  return found;
}

function executableScript(type) {
  type = (type ?? "").trim().toLowerCase();
  return !type || type === "module" || /^(?:text|application)\/(?:java|ecma)script$/.test(type);
}

export async function verifyDeployment(address, expectedCommit, request = fetch) {
  const base = new URL(address);
  assert.equal(base.protocol, "https:", "Deployment verification requires HTTPS.");
  assert.equal(base.pathname, "/", "Provide the deployment's root URL.");
  if (expectedCommit !== undefined)
    assert.match(expectedCommit, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, "Expected a full Git commit SHA.");
  const signal = AbortSignal.timeout(20000);
  const verified = new Set();

  async function get(path, type) {
    const url = new URL(path, base);
    assert.equal(url.origin, base.origin, `Unexpected external asset: ${url.href}`);
    const response = await request(url, { signal, cache: "no-store", redirect: "manual" });
    assert.ok(response.ok, `${url.href} returned HTTP ${response.status}`);
    assert.match(response.headers.get("content-type") || "", type, `${url.href} has the wrong content type.`);
    verified.add(url.href);
    return response;
  }

  const document = await (await get("/", /text\/html/)).text();
  assert.match(document, /<flower-care(?:\s|>)/, "The deployed page is not the Flower Care app.");
  const documentElements = elements(document, new Set(["link", "meta", "script"]));
  const commitTag = documentElements.find(
    ({ name, attributes }) => name === "meta" && attributes.get("name") === "flower-care-commit",
  );
  const commit = commitTag?.attributes.get("content");
  assert.ok(commit, "The app's build commit is missing.");
  if (expectedCommit !== undefined)
    assert.equal(commit, expectedCommit, `The deployed commit is ${commit}, expected ${expectedCommit}.`);
  const scripts = documentElements
    .filter(({ name, attributes }) => name === "script" && executableScript(attributes.get("type") ?? ""))
    .map(({ attributes }) => attributes.get("src"))
    .filter(Boolean)
    .map((path) => ({ path, type: /(?:text|application)\/(?:java|ecma)script/ }));
  const stylesheets = documentElements
    .filter(
      ({ name, attributes }) =>
        name === "link" && (attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("stylesheet"),
    )
    .map(({ attributes }) => attributes.get("href"))
    .filter(Boolean)
    .map((path) => ({ path, type: /text\/css/ }));
  const bundles = [...scripts, ...stylesheets];
  assert.ok(scripts.length, "The app's executable JavaScript bundle is missing.");
  assert.ok(stylesheets.length, "The app's stylesheet link is missing.");
  for (const { path, type } of bundles) {
    const bundle = await get(path, type);
    assert.ok((await bundle.text()).trim(), `The app bundle ${path} is empty.`);
  }

  const manifestTag = documentElements.find(
    ({ name, attributes }) =>
      name === "link" && (attributes.get("rel") ?? "").toLowerCase().split(/\s+/).includes("manifest"),
  );
  const manifestPath = manifestTag?.attributes.get("href");
  assert.ok(manifestPath, "The app's manifest link is missing.");
  const manifest = await (await get(manifestPath, /application\/(?:manifest\+)?json/)).json();
  assert.equal(manifest.name, "Flower Care", "Unexpected app manifest.");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  const pngIcons = Array.isArray(manifest.icons) ? manifest.icons.filter((item) => item?.type === "image/png") : [];
  for (const size of [192, 512]) {
    const icon = pngIcons.find((item) => (item.sizes ?? "").split(/\s+/).includes(`${size}x${size}`));
    assert.ok(icon, `The ${size}px install icon is missing.`);
  }
  for (const icon of pngIcons) {
    assert.ok(icon.src, "An advertised PNG install icon has no source URL.");
    const data = Buffer.from(await (await get(icon.src, /image\/png/)).arrayBuffer());
    assert.ok(data.length >= 24, `The advertised PNG install icon ${icon.src} is incomplete.`);
    assert.deepEqual(data.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    assert.ok(width > 0 && height > 0, "Install icon dimensions are invalid.");
    for (const dimensions of (icon.sizes ?? "").split(/\s+/)) {
      const match = dimensions.match(/^(\d+)x(\d+)$/);
      if (match) {
        assert.equal(width, Number(match[1]), "Install icon width does not match the manifest.");
        assert.equal(height, Number(match[2]), "Install icon height does not match the manifest.");
      }
    }
  }
  const worker = await (await get("/sw.js", /(?:text|application)\/javascript/)).text();
  assert.match(worker, /flower-care-/, "The offline worker is missing.");
  const precache = worker.match(/\bconst\s+ASSETS\s*=\s*(\[[\s\S]*?\]);/);
  assert.ok(precache, "The offline worker's precache list is missing.");
  const assets = JSON.parse(precache[1]);
  assert.ok(Array.isArray(assets) && assets.every((asset) => typeof asset === "string"), "Invalid precache list.");
  assert.ok(assets.includes("/"), "The offline shell does not cache the root page.");
  assert.ok(!assets.includes("/index.html"), "The offline shell redundantly caches /index.html.");
  for (const { path } of bundles) {
    assert.ok(assets.includes(new URL(path, base).pathname), `The offline shell does not cache ${path}.`);
  }
  for (const path of assets) {
    const pathname = new URL(path, base).pathname.toLowerCase();
    const type =
      pathname === "/"
        ? /text\/html/
        : /\.(?:m?js)$/.test(pathname)
          ? /(?:text|application)\/(?:java|ecma)script/
          : /\.css$/.test(pathname)
            ? /text\/css/
            : /\.svg$/.test(pathname)
              ? /image\/svg\+xml/
              : /\.png$/.test(pathname)
                ? /image\/png/
                : /\.webmanifest$/.test(pathname)
                  ? /application\/(?:manifest\+)?json/
                  : undefined;
    assert.ok(type, `Unsupported offline precache resource: ${path}`);
    const url = new URL(path, base);
    if (!verified.has(url.href)) await get(path, type);
  }
  return { url: base.href, bundles: bundles.length, commit };
}

export async function verifyWithRetry(address, expectedCommit, { request = fetch, wait = delay } = {}) {
  for (let attempt = 1; attempt <= 6; attempt++) {
    try {
      return await verifyDeployment(address, expectedCommit, request);
    } catch (error) {
      console.error(`Deployment verification attempt ${attempt}/6 failed: ${error.message}`);
      if (error.cause) console.error(error.cause.message);
      if (attempt === 6) throw error;
      await wait(10000);
    }
  }
}

if (import.meta.main) {
  const address = process.argv[2];
  if (!address) {
    console.error("Usage: node scripts/verify-deployment.js https://deployment.example/ [expected-commit-sha]");
    process.exitCode = 1;
  } else {
    try {
      const result = await verifyWithRetry(address, process.argv[3]);
      console.log(
        `Verified ${result.url} (commit ${result.commit}): app shell, ${result.bundles} bundles, install manifest/icons and offline worker.`,
      );
    } catch {
      // Each failed attempt is reported by verifyWithRetry.
      process.exitCode = 1;
    }
  }
}
