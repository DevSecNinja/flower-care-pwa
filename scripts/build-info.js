import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export async function buildInfo({
  env = process.env,
  request = fetch,
  tagsAt = async (commit, tag) => {
    const { stdout } = await execFileAsync("git", ["tag", "--points-at", commit, "--list", tag]);
    return stdout.trim().split("\n").includes(tag);
  },
} = {}) {
  const { version } = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) throw new Error("Invalid package version.");
  const tag = `v${version}`;
  const commit = env.APP_COMMIT_SHA ?? env.CF_PAGES_COMMIT_SHA;
  if (commit !== undefined && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit))
    throw new Error("The build commit must be a full Git commit SHA.");

  if (!commit) return { commit: "local", version: `${tag} (local)` };
  if (env.GITHUB_EVENT_NAME === "release") {
    if ((env.APP_RELEASE_TAG || env.GITHUB_REF?.replace(/^refs\/tags\//, "")) !== tag)
      throw new Error("Release tag does not match the package version.");
    if (!(await tagsAt(commit, tag))) throw new Error("The selected release tag does not point to the build commit.");
    return { commit, version: tag };
  }
  if (!["push", "workflow_dispatch"].includes(env.GITHUB_EVENT_NAME)) {
    return { commit, version: `${tag} (unreleased)` };
  }
  if (!env.GITHUB_REPOSITORY || !env.GITHUB_TOKEN)
    throw new Error("GitHub release lookup requires repository and token.");
  const response = await request(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/releases/tags/${tag}`, {
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      "X-GitHub-Api-Version": "2022-11-28",
    },
  });
  if (response.status === 404) return { commit, version: `${tag} (unreleased)` };
  if (!response.ok) throw new Error(`GitHub release lookup failed with HTTP ${response.status}.`);
  const release = await response.json();
  if (release.tag_name !== tag || typeof release.draft !== "boolean")
    throw new Error("GitHub returned invalid release metadata.");
  const published = release.draft === false && Boolean(release.published_at);
  if (!published) return { commit, version: `${tag} (unreleased)` };
  const exact = await tagsAt(commit, tag);
  return { commit, version: exact ? tag : `${tag} (unreleased)` };
}
