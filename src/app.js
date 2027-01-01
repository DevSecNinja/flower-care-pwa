import { html, LitElement } from "lit";
import { Sensor } from "./sensor.js";
import "./style.css";

class FlowerCare extends LitElement {
  static properties = {
    sensorState: { state: true },
    offline: { state: true },
    offlineReady: { state: true },
    offlineMessage: { state: true },
    installPrompt: { state: true },
  };

  constructor() {
    super();
    this.sensor = new Sensor(navigator.bluetooth, (state) => {
      const controls = this.querySelector(".buttons");
      if (
        (this.sensorState?.connected || this.sensorState?.busy) &&
        !state.connected &&
        !state.busy &&
        controls?.querySelector(".quiet") === document.activeElement
      ) {
        controls.focus();
      }
      this.sensorState = state;
    });
    this.sensorState = this.sensor.state;
    this.offline = !navigator.onLine;
    this.offlineReady = Boolean(navigator.serviceWorker?.controller);
    this.offlineMessage = "";
    this.networkChanged = () => {
      this.offline = !navigator.onLine;
    };
    this.beforeInstall = (event) => {
      event.preventDefault();
      this.installPrompt = event;
    };
    this.installed = () => {
      this.installPrompt = undefined;
    };
    this.controllerChanged = () => {
      if (navigator.serviceWorker?.controller) {
        this.offlineReady = true;
        this.offlineMessage = "";
      }
    };
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    window.addEventListener("online", this.networkChanged);
    window.addEventListener("offline", this.networkChanged);
    window.addEventListener("beforeinstallprompt", this.beforeInstall);
    window.addEventListener("appinstalled", this.installed);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    window.removeEventListener("online", this.networkChanged);
    window.removeEventListener("offline", this.networkChanged);
    window.removeEventListener("beforeinstallprompt", this.beforeInstall);
    window.removeEventListener("appinstalled", this.installed);
    navigator.serviceWorker?.removeEventListener("controllerchange", this.controllerChanged);
    this.installingWorker?.removeEventListener("statechange", this.workerStateChanged);
    this.sensor.disconnect();
  }

  async firstUpdated() {
    if (!import.meta.env.PROD) return;
    if (!("serviceWorker" in navigator)) {
      this.offlineMessage = "This browser cannot cache the app for offline use.";
      return;
    }
    const serviceWorker = navigator.serviceWorker;
    this.offlineReady = Boolean(serviceWorker.controller);
    serviceWorker.addEventListener("controllerchange", this.controllerChanged);
    try {
      const registration = await serviceWorker.register("/sw.js", { updateViaCache: "none" });
      const installing = registration.installing;
      if (!serviceWorker.controller && installing) {
        this.installingWorker = installing;
        this.workerStateChanged = () => {
          if (installing.state === "redundant" && !serviceWorker.controller) {
            this.offlineMessage = "Offline support could not start. Reload this page while online to retry.";
            installing.removeEventListener("statechange", this.workerStateChanged);
            this.installingWorker = undefined;
          }
        };
        installing.addEventListener("statechange", this.workerStateChanged);
        this.workerStateChanged();
      } else if (!serviceWorker.controller && !registration.active && !registration.waiting) {
        this.offlineMessage = "Offline support could not start. Reload this page while online to retry.";
      }
    } catch (error) {
      this.offlineMessage = serviceWorker.controller
        ? `Offline support update failed; the current app shell remains available: ${error.message}`
        : `Offline support could not start: ${error.message}. Reload this page while online to retry.`;
    }
  }

  async install() {
    const prompt = this.installPrompt;
    this.installPrompt = undefined;
    try {
      await prompt.prompt();
    } catch (error) {
      this.offlineMessage = `Installation could not start: ${error.message}. Use your browser's install menu instead.`;
    }
  }

  disconnectSensor() {
    this.querySelector(".buttons")?.focus();
    this.sensor.disconnect();
  }

  render() {
    const { connected, busy, canReconnect, name, reading, error, warning } = this.sensorState;
    const offerReconnect = canReconnect && !connected;
    const supported = Boolean(navigator.bluetooth) && window.isSecureContext;
    const number = (value) => (value === undefined || value === null ? "--" : value.toLocaleString());
    const metrics = [
      ["Soil moisture", number(reading?.moisture), "%", "A little insight below the surface", "water"],
      [
        "Temperature",
        reading ? reading.temperature.toFixed(1) : "--",
        "\u00b0C",
        "The air around your plant",
        "temperature",
      ],
      ["Light", number(reading?.light), "lux", "A snapshot of the sunshine", "light"],
      ["Soil conductivity", number(reading?.conductivity), "\u00b5S/cm", "An indicator of dissolved salts", "soil"],
    ];
    return html`
      <header class="topbar"><a class="brand" href="/" aria-label="Flower Care home">
        <img src="/icon.svg" alt="" width="36" height="36" /> Flower Care</a>
        <span class="local-badge">Your plants. Your data.</span>
      </header>
      <main>
        <section class="intro" aria-labelledby="title">
          <div><p class="eyebrow">A LITTLE CLOSER TO YOUR PLANTS</p>
            <h1 id="title">Let your plants<br /><em>tell you more.</em></h1>
            <p class="lede">Meet your plant where it grows. Connect a Mi Flora or Flower Care sensor
              for a fresh look at its soil, light, and surroundings.</p>
          </div>
          <aside class="connection" aria-labelledby="connection-title">
            <span class="eyebrow">DIRECT FROM YOUR SENSOR</span>
            <h2 id="connection-title">A moment of connection</h2>
            <p>No account, no hub, no cloud. Just your plant sensor and Bluetooth.</p>
            <p class="status" role="status"><span class=${connected ? "dot connected" : "dot"}></span>
              ${busy ? "Reading your sensor..." : connected ? `Connected to ${name}` : canReconnect ? `Not connected to ${name}` : "Ready when you are"}</p>
            <div class="buttons" role="group" aria-label="Sensor controls" tabindex="-1">
              <button type="button" class=${offerReconnect ? "" : "primary"} @click=${() => this.sensor.connect()}
                ?disabled=${busy || !supported}>${connected || canReconnect ? "Choose sensor" : "Connect sensor"}</button>
              <button type="button" class=${offerReconnect ? "primary" : ""}
                @click=${() => (offerReconnect ? this.sensor.reconnect() : this.sensor.refresh())}
                ?disabled=${busy || !(connected || canReconnect)}>${offerReconnect ? "Reconnect" : "Refresh"}</button>
              ${connected || busy ? html`<button type="button" class="quiet" @click=${() => this.disconnectSensor()}>Disconnect</button>` : ""}
            </div>
            ${
              !supported
                ? html`<p class="notice">Web Bluetooth needs HTTPS (or localhost) and a supported browser.
              Try Chrome or Edge on Windows, macOS, or Android. Safari, Firefox, and iPhone/iPad browsers are not supported.</p>`
                : ""
            }
            ${
              offerReconnect && !busy
                ? html`<p class="notice">Reconnect uses the sensor you already chose. "Paired" in the browser's picker
              means this site may use the sensor, not that it is connected. If Reconnect keeps failing, use Choose sensor.</p>`
                : ""
            }
            <p class="feedback" role="alert">${error}</p>
            <p class="feedback" role="status">${warning}</p>
          </aside>
        </section>
        <section aria-labelledby="readings-title">
          <div class="section-heading"><h2 id="readings-title">A little plant perspective</h2>
            <span class="reading-label">${reading ? (connected ? "LAST READ" : "LAST READ \u00b7 DISCONNECTED") : "WAITING FOR YOUR FIRST READING"}</span>
          </div>
          <div class="metrics">${metrics.map(
            ([label, value, unit, hint, kind]) => html`
            <article class="metric ${kind}"><span class="metric-mark" aria-hidden="true"></span>
              <h3>${label}</h3><p class="value">${value}<span>${unit}</span></p><p class="hint">${hint}</p></article>
          `,
          )}</div>
          <div class="reading-footer">
            <p>${
              reading
                ? html`Read from ${name} at <time datetime=${reading.updated.toISOString()}>${reading.updated.toLocaleString()}</time>.
              Readings are snapshots, not continuous monitoring.`
                : "Real readings will appear here. No sample data is shown."
            }</p>
            <p>Sensor battery <strong>${number(reading?.battery)}${reading?.battery != null ? "%" : ""}</strong></p>
          </div>
        </section>
        <section class="guide" aria-labelledby="guide-title">
          <div><p class="eyebrow">SMALL SENSOR, SIMPLE ROUTINE</p><h2 id="guide-title">From pot to perspective.</h2>
            <p>Works with compatible Xiaomi Mi Flora / HHCC Flower Care Bluetooth Low Energy probes
              that expose the Flower Care GATT service. The original Flower care device was verified in a browser prototype;
              other models and firmware may differ.</p>
            <p>These are sensor measurements, not plant-specific care advice. Conductivity is not a direct
              fertilizer recommendation. Check placement and soil contact before acting on a reading.</p>
          </div>
          <ol><li><strong>Place the probe.</strong> Set it in the root zone, about halfway between the stem and pot edge,
              away from the stem and thick roots. Insert at least two-thirds of the metal probe, leaving the plastic head
              above soil and exposed to the plant's light. Moisten hard or dry soil first; never force the probe.</li>
            <li><strong>Choose your sensor.</strong> Select Connect sensor, then choose Flower care, Flower Care, or HHCC
              in the browser's Bluetooth picker. Allow Bluetooth permissions.</li>
            <li><strong>Take a fresh look.</strong> Refresh when you want another snapshot. If the connection ends,
              your last reading stays on screen and Reconnect tries the same sensor again. Disconnect when finished.
              Nothing is uploaded or saved between visits.</li></ol>
          <p class="hint">Placement guidance is based on the
            <a href="https://www.notice-facile.com/en/manual/1991945/xiaomi+huahuacacao-flower-care-hhccjcy01hhcc">Flower Care manual</a>.</p>
        </section>
        <section class="install" aria-labelledby="install-title">
          <div><h2 id="install-title">A home for your plant check-ins.</h2>
            <p>Install from your browser's app menu. Once the app confirms its offline shell is ready, it works offline,
              including Bluetooth readings in supported browsers. Installation does not add Bluetooth support.</p>
            <p role="status">${this.offline ? "You are offline. Bluetooth does not need an internet connection." : ""}
              ${this.offlineReady ? "The offline app shell is ready." : ""} ${this.offlineMessage}</p>
          </div>
          ${this.installPrompt ? html`<button type="button" @click=${this.install}>Install Flower Care</button>` : ""}
        </section>
      </main>
      <footer>Made for quieter plant care. <span>Local Bluetooth &middot; No accounts &middot; No tracking</span></footer>
    `;
  }
}

customElements.define("flower-care", FlowerCare);
