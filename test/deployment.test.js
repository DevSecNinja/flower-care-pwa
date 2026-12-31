import assert from "node:assert/strict";
import { test } from "node:test";
import { makeIcon } from "../scripts/icons.js";
import { verifyDeployment, verifyWithRetry } from "../scripts/verify-deployment.js";

const acceptance = "https://acceptance.example.test/";
const commit = "a".repeat(40);
const document = `<meta name="flower-care-commit" content="${commit}">
<!-- <script src="/assets/commented.js"></script><link rel="stylesheet" href="/assets/commented.css"> -->
<template><script src="/assets/template.js"></script><link rel="stylesheet" href="/assets/template.css"></template>
<script>const text = '<link rel="stylesheet" href="/assets/raw.css">';</script>
<flower-care></flower-care><script src="/assets/app.js"></script>
<script type="application/json" src="/assets/inert.js"></script><link rel="stylesheet" href="/assets/app.css">
<link href='/manifest.webmanifest' rel='manifest'>`;

function fixture(overrides = {}) {
  const requested = [];
  const resources = {
    "/": [document, "text/html"],
    "/assets/app.js": ["export {};", "text/javascript"],
    "/assets/app.css": ["body {font-size: 1rem}", "text/css"],
    "/icon.svg": ["<svg></svg>", "image/svg+xml"],
    "/manifest.webmanifest": [
      JSON.stringify({
        name: "Flower Care",
        start_url: "/",
        scope: "/",
        display: "standalone",
        icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png" })),
      }),
      "application/manifest+json",
    ],
    "/icon-192.png": [makeIcon(192), "image/png"],
    "/icon-512.png": [makeIcon(512), "image/png"],
    "/icon-maskable.png": [makeIcon(512), "image/png"],
    "/sw.js": [
      'const CACHE = "flower-care-example"; const ASSETS = ["/", "/assets/app.js", "/assets/app.css", "/icon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable.png", "/manifest.webmanifest"];',
      "text/javascript",
    ],
    ...overrides,
  };
  return {
    requested,
    async request(url) {
      requested.push(url.href);
      const resource = resources[url.pathname];
      if (!resource) return new Response("Not found", { status: 404 });
      return new Response(resource[0], { status: resource[2] || 200, headers: { "content-type": resource[1] } });
    },
  };
}

test("checks only the supplied deployment, not a production hostname", async () => {
  const { request, requested } = fixture();
  assert.deepEqual(await verifyDeployment(acceptance, commit, request), { url: acceptance, bundles: 2, commit });
  assert.ok(requested.includes(`${acceptance}icon.svg`));
  assert.ok(requested.includes(`${acceptance}icon-maskable.png`));
  assert.ok(requested.every((url) => !/\/assets\/(?:commented|template|raw)\./.test(new URL(url).pathname)));
  assert.ok(requested.every((url) => new URL(url).origin === new URL(acceptance).origin));
});

test("rejects HTTP errors, wrong apps and HTML fallbacks masquerading as assets", async () => {
  for (const [overrides, message] of [
    [{ "/": ["Not found", "text/html", 404] }, /HTTP 404/],
    [{ "/": ["<h1>Another site</h1>", "text/html"] }, /not the Flower Care app/],
    [{ "/assets/app.js": ["<html>fallback</html>", "text/html"] }, /wrong content type/],
    [{ "/assets/app.css": ["", "text/css"] }, /is empty/],
    [{ "/icon.svg": ["<html>fallback</html>", "text/html"] }, /wrong content type/],
    [{ "/icon-maskable.png": ["Not found", "text/html", 404] }, /HTTP 404/],
    [{ "/sw.js": ["const cache = 'flower-care-old';", "text/javascript"] }, /precache list is missing/],
    [{ "/icon-192.png": [makeIcon(512), "image/png"] }, /width does not match/],
  ]) {
    const { request } = fixture(overrides);
    await assert.rejects(verifyDeployment(acceptance, commit, request), message);
  }
});

test("requires executable scripts and actual stylesheet links", async () => {
  for (const [html, reason] of [
    [
      document.replace('<link rel="stylesheet" href="/assets/app.css">', '<link href="/assets/app.css">'),
      "missing stylesheet relation",
    ],
    [
      document.replace(
        '<script src="/assets/app.js"></script>',
        '<script type="application/json" src="/assets/app.js"></script>',
      ),
      "inert script",
    ],
    [
      document.replace(
        '<script src="/assets/app.js"></script>',
        '<script type="text/javascript; charset=utf-8" src="/assets/app.js"></script>',
      ),
      "script MIME parameters",
    ],
    [
      document.replace(
        '<script src="/assets/app.js"></script>',
        '<script data-note=" type=module " type="application/json" src="/assets/app.js"></script>',
      ),
      "quoted script-type decoy",
    ],
    [
      document.replace(
        '<link rel="stylesheet" href="/assets/app.css">',
        `<link data-note=' rel=stylesheet href="/assets/app.css" ' rel="alternate" href="/assets/app.css">`,
      ),
      "quoted stylesheet-attribute decoys",
    ],
    [
      document.replace('<script src="/assets/app.js"></script>', '<!--<script src="/assets/app.js"></script>-->'),
      "commented script",
    ],
    [
      document.replace(
        '<link rel="stylesheet" href="/assets/app.css">',
        '<!--<link rel="stylesheet" href="/assets/app.css">-->',
      ),
      "commented stylesheet",
    ],
  ]) {
    const { request } = fixture({ "/": [html, "text/html"] });
    await assert.rejects(
      verifyDeployment(acceptance, commit, request),
      /executable JavaScript bundle is missing|stylesheet link is missing/,
      reason,
    );
  }
});

test("rejects external assets without requesting them", async () => {
  const { request, requested } = fixture({
    "/": [document.replace("/assets/app.js", "https://other.example/app.js"), "text/html"],
  });
  await assert.rejects(verifyDeployment(acceptance, commit, request), /Unexpected external asset/);
  assert.deepEqual(requested, [acceptance]);
});

test("requires HTTPS before making any request", async () => {
  const { request, requested } = fixture();
  await assert.rejects(verifyDeployment("http://acceptance.example.test/", commit, request), /requires HTTPS/);
  assert.deepEqual(requested, []);
});

test("retries a healthy stale alias until it serves the expected build commit", async (t) => {
  const errors = t.mock.method(console, "error", () => {});
  const healthy = fixture();
  const stale = fixture({ "/": [document.replace(commit, "b".repeat(40)), "text/html"] });
  let attempts = 0;
  const waits = [];
  const result = await verifyWithRetry(acceptance, commit, {
    request(url, options) {
      if (url.pathname === "/") attempts++;
      return (attempts === 1 ? stale : healthy).request(url, options);
    },
    async wait(ms) {
      waits.push(ms);
    },
  });
  assert.equal(result.commit, commit);
  assert.equal(attempts, 2);
  assert.deepEqual(waits, [10000]);
  assert.match(errors.mock.calls[0].arguments[0], /deployed commit/);
});

test("rejects cross-target redirects rather than following them", async () => {
  for (const [source, target] of [
    [acceptance, "https://production.example.test/"],
    ["https://production.example.test/", acceptance],
  ]) {
    const healthy = fixture();
    const visited = [];
    async function request(url, options) {
      visited.push(url.href);
      if (url.href === source) {
        if (options.redirect === "manual") return new Response(null, { status: 302, headers: { location: target } });
        return request(new URL(target), options);
      }
      return healthy.request(url, options);
    }
    await assert.rejects(verifyDeployment(source, commit, request), /HTTP 302/);
    assert.deepEqual(visited, [source]);
  }
});

test("requires a working same-origin manifest link from the actual HTML", async () => {
  for (const [html, message] of [
    [document.replace("<link href='/manifest.webmanifest' rel='manifest'>", ""), /manifest link is missing/],
    [document.replace("/manifest.webmanifest", "/broken.webmanifest"), /HTTP 404/],
    [document.replace("/manifest.webmanifest", "https://production.example.test/app.webmanifest"), /external asset/],
  ]) {
    const { request, requested } = fixture({ "/": [html, "text/html"] });
    await assert.rejects(verifyDeployment(acceptance, commit, request), message);
    assert.ok(requested.every((url) => new URL(url).origin === new URL(acceptance).origin));
  }
  const healthy = fixture();
  const requested = [];
  await verifyDeployment(acceptance, commit, (url, options) => {
    requested.push(url.pathname);
    if (url.pathname === "/")
      return new Response(document.replace("/manifest.webmanifest", "/alternate.webmanifest"), {
        headers: { "content-type": "text/html" },
      });
    return healthy.request(
      url.pathname === "/alternate.webmanifest" ? new URL("/manifest.webmanifest", url) : url,
      options,
    );
  });
  assert.ok(requested.includes("/alternate.webmanifest"));
  assert.ok(requested.indexOf("/alternate.webmanifest") < requested.indexOf("/sw.js"));
  assert.ok(requested.indexOf("/manifest.webmanifest") > requested.indexOf("/sw.js"));
});

test("requires root and bundle entries in the actual precache, not decoy strings", async () => {
  for (const [assets, message] of [
    ['["/assets/app.js", "/assets/app.css"]', /does not cache the root/],
    ['["/"]', /does not cache \/assets\/app.js/],
    ['["/", "/assets/app.js"]', /does not cache \/assets\/app.css/],
    [
      '["/", "/index.html", "/assets/app.js", "/assets/app.css", "/icon.svg", "/icon-192.png", "/icon-512.png", "/icon-maskable.png", "/manifest.webmanifest"]',
      /redundantly caches \/index.html/,
    ],
  ]) {
    const { request } = fixture({
      "/sw.js": [
        `const CACHE = "flower-care-test"; const ASSETS = ${assets};
        // Decoys: / /assets/app.js /assets/app.css`,
        "text/javascript",
      ],
    });
    await assert.rejects(verifyDeployment(acceptance, commit, request), message);
  }
});

test("validates every advertised PNG install icon", async () => {
  const manifest = {
    name: "Flower Care",
    start_url: "/",
    scope: "/",
    display: "standalone",
    icons: [192, 512].map((size) => ({ src: `/icon-${size}.png`, sizes: `${size}x${size}`, type: "image/png" })),
  };
  manifest.icons.push({ src: "/extra-192.png", sizes: "192x192", type: "image/png" });
  const { request } = fixture({
    "/manifest.webmanifest": [JSON.stringify(manifest), "application/manifest+json"],
    "/extra-192.png": [makeIcon(512), "image/png"],
  });
  await assert.rejects(verifyDeployment(acceptance, commit, request), /width does not match/);
});
