# Flower Care

A small, local-first PWA for checking a plant's surroundings directly from a
Mi Flora / HHCC Flower Care Bluetooth Low Energy sensor. Built with Lit, Vite,
and browser APIs. No account, backend, hub, analytics, or cloud sensor storage.

**Production:** [flower-care.ravensberg.org](https://flower-care.ravensberg.org/).
The site is live on the owner-managed custom domain. The
[acceptance site](https://acceptance.flower-care-pwa.pages.dev/) is also available.

## Use it

1. Open the site over **HTTPS**, or use localhost during development.
2. Place the metal probe in the root zone about halfway between the stem and
   pot edge, avoiding the stem and thick roots. Insert at least two-thirds of
   the metal probe, leaving the plastic head above soil and exposed to the
   plant's light. Moisten hard or dry soil first; do not force the probe.
3. Enable Bluetooth and allow the browser's Bluetooth permissions. Keep the
   sensor nearby and close other apps connected to it.
4. Choose **Connect sensor**, then select a device named `Flower care`,
   `Flower Care`, or beginning with `HHCC` in the browser picker.
5. Read temperature, light, soil moisture, conductivity, and battery.
   **Refresh** takes another snapshot. **Disconnect** releases the probe.
6. After a disconnect, **Reconnect** connects to the same sensor and takes a new
   reading without reopening the picker. **Choose sensor** opens the picker.

You can use multiple probes sequentially: choose a different sensor in the
browser picker, then save it as a new plant or explicitly associate it with an
existing plant. Give plants local labels to distinguish probes with the same
advertised name. Only the selected probe is connected and read; the app does not
monitor multiple probes simultaneously or sample in the background. Each
plant's saved history remains separate. Select plants to overlay their snapshots
on four stacked graphs: soil moisture (%), temperature (°C), light (lux), and
soil conductivity (µS/cm). Each graph has its own labeled value scale, with
plant colors and legends shared across graphs. Value axes use evenly spaced,
rounded steps chosen per measurement, and the time axis marks round times or
dates while each point sits at its actual timestamp. The 7-day, 30-day, and all-history
filters apply to all graphs, statistics, and the exact-reading table.
Hover, focus with the keyboard, or tap a point for its date and value.
Lines connect actual saved snapshots, not continuous measurements; a single
snapshot appears as one point. No plant-specific recommended thresholds are shown.
The table retains every selected plant's reading in All history, including battery.
Name a new plant when saving its first reading, or edit its name later in the
history section. That browser-local name appears in Flower Care's connection
status, reading timestamp, and history selector. The Bluetooth picker is owned
by the browser or operating system and may still show a MAC address or another
device name; Flower Care cannot change that name on the sensor.

Readings are snapshots, not continuous monitoring. Choose a new plant or
explicitly associate an unfamiliar sensor with an existing plant before
its readings are saved. Plant labels are editable, and similarly named
sensors remain separate unless you choose to associate them.
After disconnecting, the last reading remains visibly labeled with its timestamp.
Zero moisture or conductivity is a real decoded value, not missing data.
Check soil contact and placement before interpreting it. Conductivity measures
dissolved salts and is not a plant-specific fertilizer recommendation.

### Paired is not connected

Chromium's picker shows **Paired** when this site already has permission to use
a sensor. It does not show that a Bluetooth connection is open. A connection
(GATT link) is separate and can end while the permission remains.

The app does not close the connection after a successful read. Opening **Choose
sensor** leaves the current connection open; cancelling the picker keeps that
sensor connected. Selecting a replacement releases the old connection and tries
the selected sensor. **Disconnect** releases the current connection, and the
page also releases it when it closes. If the link ends before a reading, the app
reports an unexpected disconnect. After a successful reading, it notes that in
the setup tested, a disconnect shortly afterward can be expected with some Flower
Care sensors. This does not establish why a particular connection ended. The
browser does not tell the app the cause, and the app never reconnects by itself.

Reconnect works until the page is closed or reloaded. After that, choose the
sensor again. The app identifies a sensor by the browser's `BluetoothDevice.id`,
not its advertised name. That ID is specific to this site and is not a hardware
address. Chromium can assign a new one after a browser restart or permission
reset.

## Compatibility and privacy

The original browser prototype connected to the user's real `Flower care`
device. It reported 17.0 °C, 86 lux, 0% moisture, 0 µS/cm, and 100% battery;
a later read reported 17.1 °C and 14 lux with the other values unchanged.
Raw Bluetooth payloads were **not** captured. Compatibility with every Mi Flora
variant, firmware, or other plant sensor is not guaranteed.

The app uses the Flower Care GATT service `00001204-0000-1000-8000-00805f9b34fb`.
It writes `[0xa0, 0x1f]` to characteristic `1a00`, waits one second, and reads
`1a01` (measurements) and `1a02` (battery). Full UUIDs are in `src/sensor.js`.
It does not pair through a vendor account, read history, or use advertisements.
Clones exposing different services are not supported.

Use a Web Bluetooth-capable Chrome or Edge browser on Windows, macOS, or
Android with a working Bluetooth adapter. OS and browser policies can still
block access. Linux support depends on browser/platform configuration.
Safari, Firefox, and iPhone/iPad browsers do not provide the required Web
Bluetooth API. Installing this PWA does not remove that limitation.
See [Web Bluetooth browser compatibility](https://developer.mozilla.org/en-US/docs/Web/API/Web_Bluetooth_API#browser_compatibility).

Bluetooth requires a secure context (HTTPS, with a localhost exception) and an
explicit user gesture to choose a sensor. Selection always stays in the
browser's picker.
Readings are saved locally in this browser on this device for this site, not
uploaded or stored on a server. Other browsers, devices, and site origins do
not share them. Clearing browser storage or using private browsing can erase
records. Bluetooth permissions and browser-provided device IDs can change;
when an unfamiliar ID appears, verify the physical sensor before choosing an
existing plant or saving it as a new one. Pending readings remain only in the
open tab until that choice succeeds. Safe history updates require the browser's
Web Locks API; if it is unavailable, the app reports the error and keeps unsaved
readings in the open tab. Sensor data is not placed in the offline
cache. The host still receives normal site requests. No background Bluetooth
activity or automatic reconnection is used.

## Install and offline use

Use the browser's install-app menu, or the Install button when offered.
After the service worker controls the page and the app confirms that its shell
is ready, it can open offline and take Bluetooth readings on supported browsers.
First use needs internet access. A page left open during an update keeps its
existing app version; close all app tabs/windows and reopen to activate a
downloaded update. Bluetooth permissions and connections may need to be granted again.
Worker update checks and precache downloads bypass the browser's HTTP cache.
Updates deliberately do not force activation or reload an open page, which
would interrupt a live Bluetooth connection. The entire local shell must
cache successfully before installation completes; sensor readings and
external resources are never runtime-cached.

## Develop

Tools are pinned in `.mise.toml`; npm dependencies use exact versions and a
generated lockfile. Lit supplies native web components without a server-side
framework or routing stack. Node's built-in test runner avoids another test
framework dependency.

```sh
mise install
mise exec -- npm ci
mise exec -- npm run dev
mise exec -- npm test
mise exec -- npm run lint
mise exec -- npm run build
mise exec -- npm run preview
```

`dist/` is the complete static site. The build generates PNG install icons and
a versioned service worker that precaches the emitted local assets with
SHA-256 integrity checks, so mixed builds fail to install. Its cache version
includes the shell, assets, response headers, and worker template, so updates
never overwrite the active version's cache during installation. The app shell
records `APP_COMMIT_SHA` (shared workflow) or `CF_PAGES_COMMIT_SHA` (Pages Git
integration); builds without either are explicitly marked `local`.
Production offline support and PNG icons are generated during the build, not
by the development server. Test offline behavior against `npm run preview`.

Tests use **synthetic, explicitly constructed bytes** and mocked GATT devices,
not captured probe fixtures. Cases cover signed temperature, little-endian
fields, DataView offsets, zero values, truncation, optional battery failure,
connection cancellation/failure, manual reconnection, serialized operations,
and disconnect races.
Worker tests cover offline routing and cache isolation. Hardware validation
of a new build is separate; do not connect while another tab owns the probe.

## Cloudflare Pages

This repository builds static Pages output. The shared workflow uses the
repository-level `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` secrets
for production and acceptance deployments.
The shared workflow can create the `flower-care-pwa` Pages project if needed.
Acceptance deploys to Cloudflare's `acceptance` branch, leaving the Cloudflare
production branch as `main`. Neither target uses or changes GitHub's protected
`production` credentials environment.
Cloudflare currently recommends Workers Static Assets for new static sites;
Pages still supports static output and is the requested target here.
See [Cloudflare's static site guide](https://developers.cloudflare.com/pages/framework-guides/deploy-anything/).

Deployment routes:

- **Shared deployment workflow:** `.github/workflows/pages.yml` reuses
  `DevSecNinja/.github`'s pinned Pages blueprint for checks and the build.
  Builds run once in a read-only caller job and are passed to the deploy job
  as an artifact. Pushes to `main` deploy acceptance through the
  `cloudflare-pages-acceptance` environment; published GitHub releases deploy
  their tagged commit to production through `cloudflare-pages`. GitHub Pages
  and PR previews remain disabled. The API token needs Cloudflare Pages Edit
  access to the selected account. An automatic Pages Git integration would
  bypass this release gate and must not be enabled.

Release Please merges its version changes into `main` before publishing a
release, so acceptance receives those changes on the merge. Publication also
dispatches an acceptance refresh from current `main`, allowing the footer to
reflect the published version even if the merge was built before the release.
Acceptance and production runs use separate, non-canceling workflow locks.
Each surviving acceptance run resolves current `main`; each production run
resolves the most recently published release, including pre-releases, and
checks out its tag's exact commit. Deployment runs first load the resolver from
current `main`, independently of an older triggering branch or tag commit, then
check out the selected build commit. PR checks still use their event revision.
The shared blueprint uploads that checked artifact without rebuilding it.
Verification checks the resolved commit, not the triggering event's commit.

GitHub keeps one running and one pending run per lock. A delayed event can
replace a newer pending event, but its surviving run still builds the current
desired revision. Runs already in progress are allowed to finish, so a newer
merge or release can temporarily leave the site behind until the next surviving
run completes. Convergence depends on successful workflow execution and delivery
of the change's event; this is not an atomic deployment or a guarantee against
failed or canceled runs. Published tags must remain immutable. Manual uploads or
other deployment workflows are outside these locks. A release never uploads its
older tagged commit to acceptance.

The footer shows the package version and links the short commit hash to the
exact source revision. A build is marked `unreleased` unless its commit is the
published release tag. Local builds are marked `local`. The release lookup
uses the build job's read-only GitHub token; lookup failures fail the build.

The existing starter lint, secret scanning, links, and config-sync workflows
are preserved. `biome.json` follows the central config-sync template with
repo-specific generated-file exclusions. No custom deployment implementation
is duplicated locally.

### Owner-managed custom domain

The production address is `https://flower-care.ravensberg.org/`. Its Pages
**Custom domains** association and DNS are owner-managed; this repository
does not create or modify either. The hostname is live and serves the
production deployment from the published release.

A standard Pages custom domain serves the project's **production** deployment,
not the `acceptance` preview. The project uses `main` as its Cloudflare
production branch. Published releases update the production site.

Alternatively, the owner can explicitly configure a
[custom branch alias](https://developers.cloudflare.com/pages/how-to/custom-branch-aliases/)
for acceptance. That route requires a proxied Cloudflare DNS record targeting
`acceptance.flower-care-pwa.pages.dev`, after adding the domain to the project.

### Post-deployment verification

The shared blueprint still owns building and uploading the site. Once a
deployment succeeds, a read-only caller job runs the app-specific
`scripts/verify-deployment.js` smoke check. No Cloudflare credentials or npm
install are needed for verification. It checks HTTPS, executable JavaScript
and stylesheet links in the actual app shell, the install manifest and every
advertised PNG, and each URL and content type in the worker's actual precache.
It rejects the redundant `/index.html` entry, redirects, and external assets.
Each verification job requires the expected Git commit in the served HTML,
retrying stale aliases and transient publication failures before failing the
job explicitly.

Acceptance checks **only the acceptance URL**. Production verification runs
only after a successful shared workflow for a published release. For that event,
the caller enables only the production target, and the pinned blueprint
fails if the required Cloudflare secrets are missing. This makes a successful
shared job evidence of a successful production deployment, even though the
blueprint does not expose a production-specific success output. The production
check uses `https://flower-care.ravensberg.org/`.

Both targets can also be checked explicitly:

```sh
mise exec -- node scripts/verify-deployment.js https://acceptance.flower-care-pwa.pages.dev/
mise exec -- node scripts/verify-deployment.js https://flower-care.ravensberg.org/
```

Append the expected full commit SHA to either command to verify a particular
deployment rather than just site health. Both workflow checks always do
this. Without that argument, the command reports the served commit but does
not require a particular revision.

Both addresses are live. These checks do not request Bluetooth access or
connect to a probe. Unit tests use local responses without network access.
The link check also excludes Vite's source `index.html`, whose public and
generated URLs are validated against the built deployment by the Pages smoke
check instead.

## Releases

Release Please uses the central
`DevSecNinja/.github/.github/workflows/release-please.yml` blueprint.
It tracks `main`, maintains the Node package version and generated changelog,
and creates `vX.Y.Z` GitHub releases through release PRs. Use Conventional
Commit PR titles, for example `feat(sensor): add live readings`.
The bootstrap manifest starts at `0.1.0`, matching `package.json`.

The caller selects the **production** environment, provisioned by the
AppCredential setup. Its name, `main` branch restriction, and credential names
were verified through GitHub metadata without reading secret values.
Runs are restricted to
`main`, including manual dispatch, to respect its default-branch policy.
The reusable job reads `AUTOMATION_APP_ID` and
`AUTOMATION_APP_PRIVATE_KEY` from that environment; the caller forwards the
named secret per the blueprint contract. The App must be installed on this
repository with Contents and Pull requests write permissions. Missing
credentials fail closed; their values are never printed or committed.

These are **GitHub App credentials**, not Cloudflare credentials. They can
authorize GitHub release operations but do not grant access to a Cloudflare
account, create Pages projects, or authorize deployment. The separately
provided Cloudflare secrets authorize the deployment routes above, not the
GitHub App credentials.
No release workflow has been dispatched from this branch.
