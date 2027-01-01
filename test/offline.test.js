import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

async function worker() {
  const handlers = {};
  const deleted = [];
  const added = [];
  const cache = {
    async addAll(assets) {
      added.push(...assets);
    },
    async match(key) {
      return key === "/" ? "offline shell" : undefined;
    },
  };
  const source = (await readFile(new URL("../scripts/sw-template.js", import.meta.url), "utf8"))
    .replace("__VERSION__", "test")
    .replace("__INTEGRITY__", '{"/":"sha256-test","/app.js":"sha256-test"}')
    .replace('["__ASSETS__"]', '["/", "/app.js"]');
  runInNewContext(source, {
    URL,
    Request: class extends Request {
      constructor(path, options) {
        super(new URL(path, "https://flower.example"), options);
      }
    },
    self: {
      location: { origin: "https://flower.example" },
      clients: { async claim() {} },
      addEventListener(name, callback) {
        handlers[name] = callback;
      },
    },
    caches: {
      async open() {
        return cache;
      },
      async keys() {
        return ["flower-care-old", "flower-care-test", "another-app"];
      },
      async delete(key) {
        deleted.push(key);
      },
    },
    async fetch() {
      return "network";
    },
  });
  return { handlers, added, deleted };
}

test("precaches the shell and removes only old caches belonging to this app", async () => {
  const { handlers, added, deleted } = await worker();
  let pending;
  handlers.install({
    waitUntil(promise) {
      pending = promise;
    },
  });
  await pending;
  assert.deepEqual(
    added.map((request) => new URL(request.url).pathname),
    ["/", "/app.js"],
  );
  assert.ok(added.every((request) => request.cache === "reload"));
  assert.ok(added.every((request) => request.integrity === "sha256-test"));
  handlers.activate({
    waitUntil(promise) {
      pending = promise;
    },
  });
  await pending;
  assert.deepEqual(deleted, ["flower-care-old"]);
});

test("offline navigation returns shell, assets fall through, other requests are untouched", async () => {
  const { handlers } = await worker();
  async function response(path, mode = "cors", method = "GET") {
    let result;
    handlers.fetch({
      request: { url: new URL(path, "https://flower.example").href, mode, method },
      respondWith(promise) {
        result = promise;
      },
    });
    return result;
  }
  assert.equal(await response("/anything", "navigate"), "offline shell");
  assert.equal(await response("/app.js"), "network");
  assert.equal(await response("/unknown"), undefined);
  assert.equal(await response("https://other.example/app.js"), undefined);
  assert.equal(await response("/app.js", "cors", "POST"), undefined);
});
