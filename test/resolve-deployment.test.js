import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { resolveDeployment } from "../scripts/resolve-deployment.js";

const release = (id, published_at, tag_name, extra = {}) => ({ id, published_at, tag_name, draft: false, ...extra });
const options = (pages, commits = {}) => ({
  repository: "DevSecNinja/flower-care-pwa",
  token: "test",
  request: async (url) => {
    const parsed = new URL(url);
    const page = Number(parsed.searchParams.get("page"));
    return {
      ok: true,
      json: async () => (parsed.pathname.endsWith("/releases") ? (pages[page - 1] ?? []) : commits[parsed.pathname]),
    };
  },
});

test("deployment resolver uses current main independently of old events, then checks out the selected commit", async () => {
  const workflow = await readFile(new URL("../.github/workflows/pages.yml", import.meta.url), "utf8");
  const steps = workflow.split(/^\s{6}- name:/m);
  const expression = (name) => {
    const step = steps.find((block) => block.startsWith(` ${name}\n`));
    assert.ok(step, `missing ${name} step`);
    const ref = step.match(/ref:\s*\$\{\{([\s\S]*?)\}\}/)?.[1];
    assert.ok(ref, `${name} must select an explicit ref`);
    return ref;
  };
  const resolver = expression("Checkout deployment resolver");
  const eventSha = "a".repeat(40);
  for (const [event_name, ref, expected] of [
    ["release", "refs/tags/v0.1.0", "main"],
    ["push", "refs/heads/main", "main"],
    ["workflow_dispatch", "refs/heads/main", "main"],
    ["pull_request", "refs/pull/20/merge", eventSha],
    ["workflow_dispatch", "refs/heads/feature", eventSha],
  ]) {
    assert.equal(runInNewContext(resolver, { github: { event_name, ref, sha: eventSha } }, { timeout: 100 }), expected);
  }
  const selected = "b".repeat(40);
  assert.equal(
    runInNewContext(
      expression("Checkout exact desired revision"),
      { steps: { resolve: { outputs: { commit: selected } } } },
      { timeout: 100 },
    ),
    selected,
  );
});

test("resolves current main rather than the triggering acceptance commit", async () => {
  const commit = "a".repeat(40);
  const opts = options([], {
    "/repos/DevSecNinja/flower-care-pwa/git/ref/heads/main": { object: { type: "commit", sha: commit } },
  });
  assert.deepEqual(await resolveDeployment("acceptance", opts), { commit, tag: "" });
});

test("resolves the latest publication's exact tag commit regardless of release event order", async () => {
  const commit = "b".repeat(40);
  const opts = options(
    [
      [
        release(1, "2027-01-01T10:00:00Z", "v0.1.0"),
        release(3, null, "v0.3.0", { draft: true }),
        release(2, "2027-01-01T11:00:00Z", "v0.2.0", { prerelease: true }),
      ],
    ],
    { "/repos/DevSecNinja/flower-care-pwa/commits/v0.2.0": { sha: commit } },
  );
  assert.deepEqual(await resolveDeployment("production", opts), { commit, tag: "v0.2.0" });
});

test("examines every release page and breaks publication time ties deterministically", async () => {
  const commit = "c".repeat(40);
  const firstPage = Array.from({ length: 100 }, (_, index) => release(index + 1, "2027-01-01T10:00:00Z", "v0.1.0"));
  const opts = options([firstPage, [release(101, "2027-01-01T10:00:00Z", "v0.2.0")]], {
    "/repos/DevSecNinja/flower-care-pwa/commits/v0.2.0": { sha: commit },
  });
  assert.deepEqual(await resolveDeployment("production", opts), { commit, tag: "v0.2.0" });
});

test("fails closed on API errors, missing releases and invalid commits", async () => {
  await assert.rejects(resolveDeployment("production", options([[]])), /No valid published release/);
  await assert.rejects(resolveDeployment("production", options([[release(1, null, "v0.1.0")]])), /publication time/);
  await assert.rejects(
    resolveDeployment(
      "acceptance",
      options([], {
        "/repos/DevSecNinja/flower-care-pwa/git/ref/heads/main": { object: { type: "commit", sha: "invalid" } },
      }),
    ),
    /invalid deployment commit/,
  );
  await assert.rejects(
    resolveDeployment("production", { ...options([]), request: async () => ({ ok: false, status: 500 }) }),
    /HTTP 500/,
  );
});

for (const target of ["acceptance", "production"]) {
  test(`${target} converges when a delayed event replaces the newest pending run`, async () => {
    const commits = ["a".repeat(40), "b".repeat(40), "c".repeat(40)];
    let desired = 0;
    const opts = {
      repository: "DevSecNinja/flower-care-pwa",
      token: "test",
      request: async (url) => ({
        ok: true,
        json: async () => {
          if (url.includes("/git/ref/")) return { object: { type: "commit", sha: commits[desired] } };
          if (url.includes("/commits/")) {
            const index = Number(new URL(url).pathname.match(/v0\.(\d+)\.0$/)[1]);
            return { sha: commits[index] };
          }
          return Array.from({ length: desired + 1 }, (_, index) =>
            release(index + 1, `2027-01-01T1${index}:00:00Z`, `v0.${index}.0`),
          );
        },
      }),
    };
    const running = await resolveDeployment(target, opts);
    desired = 1;
    let pendingEvent = 1;
    desired = 2;
    pendingEvent = 2;
    pendingEvent = 0;
    assert.equal(running.commit, commits[0], "an in-progress deployment retains its resolved snapshot");
    assert.equal(pendingEvent, 0, "the delayed old event replaces the latest pending event");
    assert.equal((await resolveDeployment(target, opts)).commit, commits[2]);
    assert.equal(
      (await resolveDeployment(target, opts)).commit,
      commits[2],
      "another delayed event cannot restore an older commit",
    );
  });
}
