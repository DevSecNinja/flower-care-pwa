import assert from "node:assert/strict";
import { test } from "node:test";
import { makeIcon } from "../scripts/icons.js";
import { verifyDeployment } from "../scripts/verify-deployment.js";

const acceptance = "https://acceptance.example.test/";

function fixture(overrides = {}) {
  const requested = [];
  const resources = {
    "/": [
      '<flower-care></flower-care><script src="/assets/app.js"></script><link href="/assets/app.css">',
      "text/html",
    ],
    "/assets/app.js": ["export {};", "text/javascript"],
    "/assets/app.css": ["body {font-size: 1rem}", "text/css"],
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
    "/sw.js": [
      'const cache = "flower-care-example"; const assets = ["/assets/app.js", "/assets/app.css"];',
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
  assert.deepEqual(await verifyDeployment(acceptance, request), { url: acceptance, bundles: 2 });
  assert.equal(requested.length, 7);
  assert.ok(requested.every((url) => new URL(url).origin === new URL(acceptance).origin));
});

test("rejects HTTP errors, wrong apps and HTML fallbacks masquerading as assets", async () => {
  for (const [overrides, message] of [
    [{ "/": ["Not found", "text/html", 404] }, /HTTP 404/],
    [{ "/": ["<h1>Another site</h1>", "text/html"] }, /not the Flower Care app/],
    [{ "/assets/app.js": ["<html>fallback</html>", "text/html"] }, /wrong content type/],
    [{ "/assets/app.css": ["", "text/css"] }, /is empty/],
    [{ "/sw.js": ["const cache = 'flower-care-old';", "text/javascript"] }, /does not cache/],
    [{ "/icon-192.png": [makeIcon(512), "image/png"] }, /width does not match/],
  ]) {
    const { request } = fixture(overrides);
    await assert.rejects(verifyDeployment(acceptance, request), message);
  }
});

test("rejects external assets without requesting them", async () => {
  const { request, requested } = fixture({
    "/": [
      '<flower-care></flower-care><script src="https://other.example/app.js"></script><link href="/app.css">',
      "text/html",
    ],
  });
  await assert.rejects(verifyDeployment(acceptance, request), /Unexpected external asset/);
  assert.deepEqual(requested, [acceptance]);
});

test("requires HTTPS before making any request", async () => {
  const { request, requested } = fixture();
  await assert.rejects(verifyDeployment("http://acceptance.example.test/", request), /requires HTTPS/);
  assert.deepEqual(requested, []);
});
