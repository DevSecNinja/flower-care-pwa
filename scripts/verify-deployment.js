import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

export async function verifyDeployment(address, request = fetch) {
  const base = new URL(address);
  assert.equal(base.protocol, "https:", "Deployment verification requires HTTPS.");
  assert.equal(base.pathname, "/", "Provide the deployment's root URL.");
  const signal = AbortSignal.timeout(20000);

  async function get(path, type) {
    const url = new URL(path, base);
    assert.equal(url.origin, base.origin, `Unexpected external asset: ${url.href}`);
    const response = await request(url, { signal, cache: "no-store" });
    assert.ok(response.ok, `${url.href} returned HTTP ${response.status}`);
    assert.match(response.headers.get("content-type") || "", type, `${url.href} has the wrong content type.`);
    return response;
  }

  const document = await (await get("/", /text\/html/)).text();
  assert.match(document, /<flower-care(?:\s|>)/, "The deployed page is not the Flower Care app.");
  const bundles = [...document.matchAll(/(?:src|href)="([^"]+\.(?:js|css))"/g)].map((match) => match[1]);
  assert.ok(
    bundles.some((path) => path.endsWith(".js")),
    "The app's JavaScript bundle is missing.",
  );
  assert.ok(
    bundles.some((path) => path.endsWith(".css")),
    "The app's stylesheet is missing.",
  );
  for (const path of bundles) {
    const bundle = await get(path, path.endsWith(".css") ? /text\/css/ : /(?:text|application)\/javascript/);
    assert.ok((await bundle.text()).trim(), `The app bundle ${path} is empty.`);
  }

  const manifest = await (await get("/manifest.webmanifest", /application\/(?:manifest\+)?json/)).json();
  assert.equal(manifest.name, "Flower Care", "Unexpected app manifest.");
  assert.equal(manifest.start_url, "/");
  assert.equal(manifest.scope, "/");
  assert.equal(manifest.display, "standalone");
  for (const size of [192, 512]) {
    const icon = manifest.icons?.find((item) => item.sizes === `${size}x${size}` && item.type === "image/png");
    assert.ok(icon, `The ${size}px install icon is missing.`);
    const data = Buffer.from(await (await get(icon.src, /image\/png/)).arrayBuffer());
    assert.ok(data.length >= 24, `The ${size}px install icon is incomplete.`);
    assert.deepEqual(data.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    assert.equal(data.readUInt32BE(16), size, "Install icon width does not match the manifest.");
    assert.equal(data.readUInt32BE(20), size, "Install icon height does not match the manifest.");
  }
  const worker = await (await get("/sw.js", /(?:text|application)\/javascript/)).text();
  assert.match(worker, /flower-care-/, "The offline worker is missing.");
  for (const path of bundles) {
    assert.ok(worker.includes(new URL(path, base).pathname), `The offline shell does not cache ${path}.`);
  }
  return { url: base.href, bundles: bundles.length };
}

if (import.meta.main) {
  const address = process.argv[2];
  if (!address) {
    console.error("Usage: node scripts/verify-deployment.js https://deployment.example/");
    process.exitCode = 1;
  } else {
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        const result = await verifyDeployment(address);
        console.log(
          `Verified ${result.url}: app shell, ${result.bundles} bundles, install manifest/icons and offline worker.`,
        );
        break;
      } catch (error) {
        console.error(`Deployment verification attempt ${attempt}/6 failed: ${error.message}`);
        if (error.cause) console.error(error.cause.message);
        if (attempt === 6) process.exitCode = 1;
        else await delay(10000);
      }
    }
  }
}
