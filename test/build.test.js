import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { buildInfo } from "../scripts/build-info.js";
import { buildShell } from "../scripts/build-shell.js";

async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "flower-care-build-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = pathToFileURL(`${join(directory, "dist")}${sep}`);
  const templatePath = join(directory, "sw-template.js");
  await mkdir(root);
  const template = await readFile(new URL("../scripts/sw-template.js", import.meta.url), "utf8");
  await writeFile(templatePath, template);
  await writeFile(new URL("_headers", root), "/*\n  X-Content-Type-Options: nosniff\n");
  await writeFile(new URL("app.js", root), "export {};");
  return {
    root,
    templatePath,
    template,
    async build(commit = "a".repeat(40)) {
      await writeFile(
        new URL("index.html", root),
        '<html><head><meta name="flower-care-commit" content="__APP_COMMIT_SHA__"><meta name="flower-care-version" content="__APP_VERSION__"></head></html>',
      );
      await buildShell(root, { info: { commit, version: "v0.1.0 (unreleased)" }, templatePath });
      return readFile(new URL("sw.js", root), "utf8");
    },
  };
}

test("headers-only and worker-template-only changes get separate offline caches", async (t) => {
  const { root, template, templatePath, build } = await fixture(t);
  const version = (worker) => worker.match(/const CACHE = "([^"]+)"/)[1];
  const initial = await build();
  assert.equal(version(await build()), version(initial));
  assert.deepEqual(JSON.parse(initial.match(/const ASSETS = (\[[^\n]*\]);/)[1]), [
    "/",
    "/app.js",
    "/icon-192.png",
    "/icon-512.png",
    "/icon-maskable.png",
  ]);
  const integrity = JSON.parse(initial.match(/const INTEGRITY = (\{[^\n]*\});/)[1]);
  assert.equal(
    integrity["/"],
    `sha256-${createHash("sha256")
      .update(await readFile(new URL("index.html", root)))
      .digest("base64")}`,
  );
  assert.equal(
    integrity["/app.js"],
    `sha256-${createHash("sha256")
      .update(await readFile(new URL("app.js", root)))
      .digest("base64")}`,
  );
  await writeFile(new URL("_headers", root), "/*\n  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n");
  const headersChanged = await build();
  assert.notEqual(version(headersChanged), version(initial));
  assert.ok(!JSON.parse(headersChanged.match(/const ASSETS = (\[[^\n]*\]);/)[1]).includes("/_headers"));
  await writeFile(templatePath, `${template}\n// Updated worker behavior.\n`);
  assert.notEqual(version(await build()), version(headersChanged));
});

test("publishes the supplied build commit in the app shell", async (t) => {
  const { root, build } = await fixture(t);
  const commit = "b".repeat(40);
  await build(commit);
  assert.match(await readFile(new URL("index.html", root), "utf8"), new RegExp(`content="${commit}"`));
  assert.match(await readFile(new URL("index.html", root), "utf8"), /content="v0\.1\.0 \(unreleased\)"/);
  await assert.rejects(build("not-a-commit"), /full Git commit SHA/);
});

test("labels only the published release commit as a release", async () => {
  const commit = "b".repeat(40);
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const tag = `v${version}`;
  const env = {
    APP_COMMIT_SHA: commit,
    GITHUB_EVENT_NAME: "push",
    GITHUB_REPOSITORY: "DevSecNinja/flower-care-pwa",
    GITHUB_TOKEN: "test",
  };
  const request = async () => ({
    ok: true,
    status: 200,
    json: async () => ({ tag_name: tag, draft: false, published_at: "2027-01-01T00:00:00Z" }),
  });
  assert.equal((await buildInfo({ env, request, tagsAt: async () => true })).version, tag);
  assert.equal((await buildInfo({ env, request, tagsAt: async () => false })).version, `${tag} (unreleased)`);
  assert.equal((await buildInfo({ env, request: async () => ({ status: 404 }) })).version, `${tag} (unreleased)`);
  assert.equal((await buildInfo({ env: {} })).version, `${tag} (local)`);
  assert.equal(
    (await buildInfo({ env: { ...env, GITHUB_EVENT_NAME: "pull_request" } })).version,
    `${tag} (unreleased)`,
  );
  assert.equal(
    (
      await buildInfo({
        env: { ...env, GITHUB_EVENT_NAME: "release", GITHUB_REF: "refs/tags/older-event", APP_RELEASE_TAG: tag },
        tagsAt: async () => true,
      })
    ).version,
    tag,
  );
  await assert.rejects(
    buildInfo({ env: { ...env, GITHUB_EVENT_NAME: "release", GITHUB_REF: "refs/tags/wrong" } }),
    /does not match/,
  );
  await assert.rejects(
    buildInfo({
      env: { ...env, GITHUB_EVENT_NAME: "release", APP_RELEASE_TAG: tag },
      tagsAt: async () => false,
    }),
    /does not point/,
  );
  await assert.rejects(buildInfo({ env, request: async () => ({ ok: false, status: 500 }) }), /HTTP 500/);
  await assert.rejects(
    buildInfo({ env, request: async () => ({ ok: true, json: async () => ({}) }) }),
    /invalid release metadata/,
  );
});
