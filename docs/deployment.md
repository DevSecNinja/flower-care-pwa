# Deployment and releases

[Back to the README](../README.md) · [Development and architecture](development.md)

## Cloudflare Pages

| Target     | Address                                                                               | Updated by                                               |
| ---------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Production | [flower-care.ravensberg.org](https://flower-care.ravensberg.org/)                     | Published GitHub releases                                |
| Acceptance | [acceptance.flower-care-pwa.pages.dev](https://acceptance.flower-care-pwa.pages.dev/) | Pushes to `main` and a refresh after release publication |

This repository builds static Pages output. The shared workflow uses the
repository-level `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets
for production and acceptance deployments. It can create the `flower-care-pwa`
Pages project if needed. The API token needs Cloudflare Pages Edit access to
the selected account.

Acceptance deploys to Cloudflare's `acceptance` branch, leaving the Cloudflare
production branch as `main`. Neither target uses or changes GitHub's protected
`production` credentials environment. GitHub Pages and PR previews remain
disabled. An automatic Pages Git integration would bypass the release gate and
must not be enabled.

Cloudflare currently recommends Workers Static Assets for new static sites;
Pages still supports static output and is the requested target here.
See [Cloudflare's static site guide](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/).

### Workflow and revision selection

[`pages.yml`](../.github/workflows/pages.yml) reuses `DevSecNinja/.github`'s
pinned Pages blueprint. Builds run once in a read-only caller job and are
passed to the deploy job as an artifact. Pushes to `main` deploy acceptance
through the `cloudflare-pages-acceptance` environment; published GitHub releases
deploy their tagged commit to production through `cloudflare-pages`.

Release Please merges its version changes into `main` before publishing a
release, so acceptance receives those changes on the merge. Publication also
dispatches an acceptance refresh from current `main`, allowing the footer to
reflect the published version even if the merge was built before the release.
Acceptance and production runs use separate, non-canceling workflow locks.
Each surviving acceptance run resolves current `main`; each production run
resolves the most recently published release, including pre-releases, and
checks out its tag's exact commit.

Deployment runs first load the resolver from current `main`, independently of
an older triggering branch or tag commit, then check out the selected build
commit. PR checks still use their event revision. The shared blueprint uploads
that checked artifact without rebuilding it. Verification checks the resolved
commit, not the triggering event's commit.

GitHub keeps one running and one pending run per lock. A delayed event can
replace a newer pending event, but its surviving run still builds the current
desired revision. Runs already in progress are allowed to finish, so a newer
merge or release can temporarily leave the site behind until the next surviving
run completes. Convergence depends on successful workflow execution and delivery
of the change's event; this is not an atomic deployment or a guarantee against
failed or canceled runs. Published tags must remain immutable. Manual uploads or
other deployment workflows are outside these locks. A release never uploads its
older tagged commit to acceptance.

The existing starter lint, secret scanning, links, and config-sync workflows
are preserved. `biome.json` follows the central config-sync template with
repo-specific generated-file exclusions. No custom deployment implementation
is duplicated locally.

### Owner-managed custom domain

The production address is `https://flower-care.ravensberg.org/`. Its Pages
**Custom domains** association and DNS are owner-managed; this repository
does not create or modify either. The hostname serves the production deployment
from the published release.

A standard Pages custom domain serves the project's **production** deployment,
not the `acceptance` preview. The project uses `main` as its Cloudflare
production branch. Published releases update the production site.

Alternatively, the owner can explicitly configure a
[custom branch alias](https://developers.cloudflare.com/pages/how-to/custom-branch-aliases/)
for acceptance. That route requires a proxied Cloudflare DNS record targeting
`acceptance.flower-care-pwa.pages.dev`, after adding the domain to the project.

## Post-deployment verification

The shared blueprint owns building and uploading the site. Once a deployment
succeeds, a read-only caller job runs the app-specific
[`scripts/verify-deployment.js`](../scripts/verify-deployment.js) smoke check.
No Cloudflare credentials or npm install are needed for verification. It
checks HTTPS, executable JavaScript and stylesheet links in the actual app
shell, the install manifest and every advertised PNG, and each URL and content
type in the worker's actual precache. It rejects the redundant `/index.html`
entry, redirects, and external assets.

Each verification job requires the expected Git commit in the served HTML,
retrying stale aliases and transient publication failures before failing the
job explicitly. Acceptance checks **only the acceptance URL**. Production
verification runs only after a successful shared workflow for a published
release. For that event, the caller enables only the production target, and the
pinned blueprint fails if the required Cloudflare secrets are missing. This
makes a successful shared job evidence of a successful production deployment,
even though the blueprint does not expose a production-specific success output.

Both targets can also be checked explicitly:

```sh
mise exec -- node scripts/verify-deployment.js https://acceptance.flower-care-pwa.pages.dev/
mise exec -- node scripts/verify-deployment.js https://flower-care.ravensberg.org/
```

Append the expected full commit SHA to either command to verify a particular
deployment rather than just site health. Both workflow checks always do
this. Without that argument, the command reports the served commit but does
not require a particular revision.

These checks do not request Bluetooth access or connect to a probe. Unit tests
use local responses without network access. The link check excludes Vite's
source `index.html`, whose public and generated URLs are validated against the
built deployment by the Pages smoke check instead.

## Releases

[`release-please.yml`](../.github/workflows/release-please.yml) uses the central
`DevSecNinja/.github/.github/workflows/release-please.yml` blueprint.
It tracks `main`, maintains the Node package version and generated changelog,
and creates `vX.Y.Z` GitHub releases through release PRs. Use Conventional
Commit PR titles, for example `feat(sensor): add live readings`.
The current version is in [`package.json`](../package.json), with release
history in [`CHANGELOG.md`](../CHANGELOG.md).

The caller selects the **production** environment, provisioned by the
AppCredential setup. Runs are restricted to `main`, including manual dispatch,
to respect its default-branch policy. The reusable job reads
`AUTOMATION_APP_ID` and `AUTOMATION_APP_PRIVATE_KEY` from that environment;
the caller forwards the named secret per the blueprint contract. The App must
be installed on this repository with Contents and Pull requests write
permissions. Missing credentials fail closed; their values are never printed
or committed.

These are **GitHub App credentials**, not Cloudflare credentials. They can
authorize GitHub release operations but do not grant access to a Cloudflare
account, create Pages projects, or authorize deployment. The separately
provided Cloudflare secrets authorize the deployment routes above, not the
GitHub App credentials.
