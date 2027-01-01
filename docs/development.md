# Development and architecture

[Back to the README](../README.md) · [Deployment and releases](deployment.md)

## Local setup

Tools are pinned in [`.mise.toml`](../.mise.toml); npm dependencies use exact
versions and a generated lockfile. Install [mise](https://mise.jdx.dev/), then:

```sh
mise install
mise exec -- npm ci
mise exec -- npm run dev
```

Open the localhost URL printed by Vite. Web Bluetooth requires HTTPS or
localhost, even during development. See the [usage guide](usage.md) for browser
requirements and probe placement.

## Checks and production preview

```sh
mise exec -- npm test
mise exec -- npm run lint
mise exec -- npm run build
mise exec -- npm run preview
```

Production offline support and PNG install icons are generated during the
build, not by the development server. Test offline behavior against the preview
server. `dist/` is the complete static site.

Tests use **synthetic, explicitly constructed bytes** and mocked GATT devices,
not captured probe fixtures. Cases cover signed temperature, little-endian
fields, DataView offsets, zero values, truncation, optional battery failure,
connection cancellation/failure, manual reconnection, serialized operations,
and disconnect races. Worker tests cover offline routing and cache isolation.
Hardware validation of a new build is separate; do not connect while another
tab owns the probe.

## App structure

Lit supplies native web components without a server-side framework or routing
stack. Vite builds the app, and Node's built-in test runner avoids another test
framework dependency.

| File                                                                        | Responsibility                                                                               |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`src/app.js`](../src/app.js)                                               | App UI, connection controls, plant selection, history, and installation                      |
| [`src/sensor.js`](../src/sensor.js)                                         | Bluetooth lifecycle and measurement decoding                                                 |
| [`src/history.js`](../src/history.js)                                       | Validated browser-local snapshots, plant labels, history clearing, Web Locks, and statistics |
| [`src/style.css`](../src/style.css) / [`src/tokens.css`](../src/tokens.css) | Layout, typography, and design tokens                                                        |
| [`scripts/build-shell.js`](../scripts/build-shell.js)                       | Build metadata, install icons, and the versioned offline shell                               |
| [`test/`](../test/)                                                         | Unit tests and synthetic fixtures                                                            |

### Sensor protocol

The app uses the Flower Care GATT service
`00001204-0000-1000-8000-00805f9b34fb`. It writes `[0xa0, 0x1f]` to
characteristic `1a00`, waits one second, and reads `1a01` (measurements) and
`1a02` (battery). Full UUIDs are in [`src/sensor.js`](../src/sensor.js).
It does not pair through a vendor account, read sensor-side history, or use
advertisements. Clones exposing different services are not supported.

### Offline shell and build identity

The build generates PNG install icons and a versioned service worker that
precaches the emitted local assets with SHA-256 integrity checks, so mixed
builds fail to install. Its cache version includes the shell, assets, response
headers, and worker template, so updates never overwrite the active version's
cache during installation.

The app shell records `APP_COMMIT_SHA` (shared workflow) or `CF_PAGES_COMMIT_SHA`
(Pages Git integration); builds without either are explicitly marked `local`.
The managed deployment must not enable Pages Git integration, which would
bypass the release gate.

The footer shows the package version and links the short commit hash to the
exact source revision. A build is marked `unreleased` unless its commit is the
published release tag. Local builds are marked `local`. The release lookup
uses the build job's read-only GitHub token; lookup failures fail the build.

## README screenshot

[`images/flower-care.png`](images/flower-care.png) shows the current app rendered
locally with synthetic readings for **Demo fern (synthetic data)**. It is not a
hardware capture, and it does not include real sensor readings or browser IDs.
The existing [`public/icon.svg`](../public/icon.svg) supplies the README logo.

To refresh the image, use the current branch's local app in an isolated browser
profile. Populate only that profile with explicitly synthetic history and
reading state; do not connect a Bluetooth sensor or open a personal browser
profile. Keep the synthetic label visible in the capture and its README
caption. Capture the existing UI, not a mockup or an unmerged feature branch.
