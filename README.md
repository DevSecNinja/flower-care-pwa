<p align="center">
  <img
    src="public/icon.svg"
    width="80"
    height="80"
    alt="Flower Care leaf logo"
  />
</p>

# Flower Care

A little closer to your plants. Read a Mi Flora / HHCC Flower Care Bluetooth
sensor directly in your browser. **No account, no hub, no cloud sensor storage.**

**[Open Flower Care](https://flower-care.ravensberg.org/)** ·
[Usage guide](docs/usage.md) · [Development](docs/development.md) ·
[Deployment](docs/deployment.md)

![Flower Care showing synthetic readings for a demo fern: soil moisture, temperature, light, and conductivity.](docs/images/flower-care.png)

_Current app UI with synthetic demo readings, not real plant data._

## A fresh look at your plant

- **Read the essentials:** soil moisture, temperature, light, conductivity, and battery.
- **Keep a local history:** name plants, save snapshots, and compare selected
  plants across four measurement graphs. Use multiple probes one at a time, and
  clear a plant's history when its sensor moves to a new plant.
- **Take it offline:** install the PWA from your browser. Once the app confirms its
  offline shell is ready, supported browsers can take Bluetooth readings offline.

## Get started

1. Open the app in **Chrome or Edge on Windows, macOS, or Android**, with Bluetooth
   enabled. Safari, Firefox, and iPhone/iPad browsers are not supported.
2. Place the probe in the root zone, away from the stem and thick roots. Insert at
   least two-thirds of the metal probe, leaving its plastic head above the soil.
   Moisten hard soil first; never force it.
3. Choose **Connect sensor**, then select your Flower Care or HHCC probe in the
   browser picker. Save its first reading as a new plant or associate it with an
   existing one. **Refresh** takes another snapshot; **Disconnect** releases it.

Readings are snapshots, not continuous monitoring or plant-specific care advice.
Sensor variants and firmware can differ. See the [usage guide](docs/usage.md)
for placement, compatibility, reconnection, and offline updates.

## Your plants. Your data.

Readings stay in this browser's local storage on this device, not on a server.
There are no accounts or analytics. Other devices, browsers, and site origins
do not share your history; clearing storage or using private browsing can erase
it. The host still receives normal site requests. There is no background
Bluetooth monitoring or automatic reconnection.

[Privacy and storage details](docs/usage.md#privacy-and-storage)

## For developers

Built with **Lit, Vite, and browser APIs**. The output is a static site.

- [Local setup, checks, and architecture](docs/development.md)
- [Cloudflare Pages, deployment verification, and releases](docs/deployment.md)
- [Acceptance site](https://acceptance.flower-care-pwa.pages.dev/) (current `main`;
  production follows published releases)
- [Changelog](CHANGELOG.md) · [License](LICENSE)
