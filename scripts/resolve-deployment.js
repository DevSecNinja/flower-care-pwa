import { appendFile } from "node:fs/promises";

export async function resolveDeployment(target, { repository, token, request = fetch } = {}) {
  if (!["acceptance", "production"].includes(target) || !repository || !token)
    throw new Error("Deployment resolution requires the target, repository and token.");
  const get = async (path) => {
    const response = await request(`https://api.github.com/repos/${repository}/${path}`, {
      headers: {
        Accept: "application/vnd.github+json",
        Authorization: `Bearer ${token}`,
        "X-GitHub-Api-Version": "2022-11-28",
      },
    });
    if (!response.ok) throw new Error(`GitHub deployment lookup failed with HTTP ${response.status}.`);
    return response.json();
  };
  const commitSha = (value) => {
    if (typeof value !== "string" || !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value))
      throw new Error("GitHub returned an invalid deployment commit.");
    return value;
  };
  if (target === "acceptance") {
    const ref = await get("git/ref/heads/main");
    if (ref.object?.type !== "commit") throw new Error("Main does not point to a commit.");
    return { commit: commitSha(ref.object.sha), tag: "" };
  }
  let latest;
  for (let page = 1; ; page++) {
    const releases = await get(`releases?per_page=100&page=${page}`);
    if (!Array.isArray(releases)) throw new Error("GitHub returned an invalid release list.");
    for (const release of releases) {
      if (!Number.isSafeInteger(release.id) || typeof release.draft !== "boolean")
        throw new Error("GitHub returned invalid release metadata.");
      if (release.draft) continue;
      const published = Date.parse(release.published_at);
      if (!Number.isFinite(published)) throw new Error("GitHub returned an invalid publication time.");
      if (!latest || published > latest.published || (published === latest.published && release.id > latest.id))
        latest = { id: release.id, published, tag: release.tag_name };
    }
    if (releases.length < 100) break;
  }
  if (!latest || typeof latest.tag !== "string" || !/^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(latest.tag))
    throw new Error("No valid published release was found.");
  const commit = await get(`commits/${encodeURIComponent(latest.tag)}`);
  return { commit: commitSha(commit.sha), tag: latest.tag };
}

if (import.meta.main) {
  const { commit, tag } = await resolveDeployment(process.env.DEPLOY_TARGET, {
    repository: process.env.GITHUB_REPOSITORY,
    token: process.env.GH_TOKEN,
  });
  await appendFile(process.env.GITHUB_OUTPUT, `commit=${commit}\ntag=${tag}\n`);
}
