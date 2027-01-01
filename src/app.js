import { html, LitElement, svg } from "lit";
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";
import { History, METRICS, statistics } from "./history.js";
import { Sensor } from "./sensor.js";
import "./style.css";

class FlowerCare extends LitElement {
  static properties = {
    sensorState: { state: true },
    offline: { state: true },
    offlineReady: { state: true },
    offlineMessage: { state: true },
    installPrompt: { state: true },
    savedHistory: { state: true },
    selectedPlant: { state: true },
    selectedMetric: { state: true },
    storageError: { state: true },
    pendingDevices: { state: true },
  };

  constructor() {
    super();
    this.savedHistory = { version: 1, sensors: [] };
    this.selectedPlant = "";
    this.selectedMetric = "moisture";
    this.storageError = "";
    this.pendingDevices = new Map();
    this.savingDevices = new Set();
    this.lastReading = null;
    try {
      this.history = new History(window.localStorage);
      this.savedHistory = this.history.load();
      this.selectedPlant = this.savedHistory.sensors[0]?.id || "";
    } catch (error) {
      this.storageError = `Local history is unavailable: ${error.message}`;
    }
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
      this.captureReading(state);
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

  captureReading({ deviceId, name, reading }) {
    if (!deviceId || !reading || reading === this.lastReading) return;
    this.lastReading = reading;
    const pending = new Map(this.pendingDevices);
    const previous = pending.get(deviceId);
    const entry = { name, readings: [...(previous?.readings || [])] };
    const index = entry.readings.findIndex((item) => item.updated.getTime() === reading.updated.getTime());
    if (index < 0) entry.readings.push(reading);
    else entry.readings[index] = reading;
    pending.set(deviceId, entry);
    this.pendingDevices = pending;
    this.savePending(deviceId);
  }

  async savePending(deviceId, plantId, label = "") {
    const entry = this.pendingDevices.get(deviceId);
    if (!entry || this.savingDevices.has(deviceId)) return;
    this.savingDevices.add(deviceId);
    let saved = false;
    try {
      if (!this.history) this.history = new History(window.localStorage);
      const current = this.history.load();
      this.savedHistory = current;
      if (!current.sensors.some((sensor) => sensor.id === this.selectedPlant)) {
        this.selectedPlant = current.sensors[0]?.id || "";
      }
      if (plantId === undefined && !current.sensors.some((sensor) => sensor.aliases.includes(deviceId))) return;
      this.savedHistory = await this.history.save(deviceId, entry.name, entry.readings, plantId, label);
      if (plantId !== undefined) {
        this.selectedPlant = this.savedHistory.sensors.find((sensor) => sensor.aliases.includes(deviceId)).id;
      }
      const pending = new Map(this.pendingDevices);
      const currentEntry = pending.get(deviceId);
      const remaining = currentEntry.readings.filter((reading) => !entry.readings.includes(reading));
      if (remaining.length) pending.set(deviceId, { ...currentEntry, readings: remaining });
      else pending.delete(deviceId);
      this.pendingDevices = pending;
      this.storageError = "";
      saved = true;
    } catch (error) {
      this.storageError = `Could not save local history: ${error.message} Readings awaiting saving remain in this tab only.`;
    } finally {
      this.savingDevices.delete(deviceId);
      if (saved && this.pendingDevices.has(deviceId)) this.savePending(deviceId);
    }
  }

  async renamePlant(event) {
    event.preventDefault();
    try {
      this.savedHistory = await this.history.rename(this.selectedPlant, new FormData(event.currentTarget).get("label"));
      this.storageError = "";
    } catch (error) {
      this.storageError = `Could not save the plant label: ${error.message}`;
    }
  }

  plantName(sensor, index) {
    return `${sensor.label || sensor.name || "Plant sensor"} (plant ${index + 1})`;
  }

  sensorDisplayName(deviceId, name) {
    return this.savedHistory.sensors.find((item) => item.aliases.includes(deviceId))?.label || name || "Plant sensor";
  }

  renderHistory() {
    const sensors = this.savedHistory.sensors;
    const sensor = sensors.find((item) => item.id === this.selectedPlant);
    const readings = sensor ? [...sensor.readings].sort((a, b) => Date.parse(a.updated) - Date.parse(b.updated)) : [];
    const metric = METRICS.find((item) => item.key === this.selectedMetric);
    const stats = statistics(readings, metric.key);
    const chart = readings.slice(-100);
    const min = chart.length ? Math.min(...chart.map((reading) => reading[metric.key])) : 0;
    const max = chart.length ? Math.max(...chart.map((reading) => reading[metric.key])) : 0;
    const first = chart.length ? Date.parse(chart[0].updated) : 0;
    const last = chart.length ? Date.parse(chart[chart.length - 1].updated) : 0;
    const points = chart.map((reading, index) => {
      const x =
        first === last
          ? chart.length === 1
            ? 300
            : 20 + (560 * index) / (chart.length - 1)
          : 20 + (560 * (Date.parse(reading.updated) - first)) / (last - first);
      const y = min === max ? 100 : 180 - (160 * (reading[metric.key] - min)) / (max - min);
      return `${x},${y}`;
    });
    const format = (value) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
    return html`
      <section class="history" aria-labelledby="history-title">
        <h2 id="history-title">Your plant history</h2>
        <p>Readings are saved locally in this browser on this device for this site, not uploaded or stored on a server.
          Other browsers, devices, and site origins do not share them. Clearing browser storage or using private browsing can erase them.
          Bluetooth permissions or browser IDs can change; choose the right plant when an unfamiliar sensor appears.</p>
        <p>History contains snapshots from actual reads, not continuous monitoring.</p>
        <p class="feedback" role="alert">${this.storageError}</p>
        ${repeat(
          [...this.pendingDevices],
          ([deviceId]) => deviceId,
          ([deviceId, entry], index) => html`
          <div class="history-choice">
            <p><strong>${entry.name || "Plant sensor"} (unassigned sensor ${index + 1})</strong> has
              ${entry.readings.length} unsaved snapshot(s) in this tab. Choose a new plant or explicitly associate it
              with an existing plant. Verify the physical sensor before associating; names may be identical.</p>
            ${
              sensors.some((item) => item.aliases.includes(deviceId))
                ? html`
              <button type="button" @click=${() => this.savePending(deviceId)}>Retry saving</button>`
                : html`
            <form @submit=${(event) => {
              event.preventDefault();
              this.savePending(deviceId, null, new FormData(event.currentTarget).get("label"));
            }}>
              <label>Flower / plant name (optional)
                <input name="label" maxlength="100" placeholder=${entry.name || "Plant sensor"} />
              </label>
              <button type="submit">Save as new plant</button>
              <p class="hint">Shown only in this app; this does not rename the Bluetooth device.</p>
            </form>
            ${
              sensors.length
                ? html`
              <form @submit=${(event) => {
                event.preventDefault();
                this.savePending(deviceId, new FormData(event.currentTarget).get("plant"));
              }}>
                <label>Existing plant
                  <select name="plant">${sensors.map((item, i) => html`<option value=${item.id}>${this.plantName(item, i)}</option>`)}</select>
                </label>
                <button type="submit">Associate and save</button>
              </form>`
                : ""
            }`
            }
          </div>`,
        )}
        ${
          !sensor
            ? html`<p>No saved readings yet. Connect a sensor and choose where to save its first snapshot.</p>`
            : html`
          <div class="history-controls">
            <label>Plant
              <select @change=${(event) => {
                this.selectedPlant = event.target.value;
              }}>
                ${sensors.map(
                  (item, i) =>
                    html`<option value=${item.id} .selected=${item.id === this.selectedPlant}>${this.plantName(item, i)}</option>`,
                )}
              </select>
            </label>
            ${keyed(
              sensor.id,
              html`              <form @submit=${this.renamePlant}>
                <label>Flower / plant name <input name="label" .value=${sensor.label} maxlength="100" placeholder=${sensor.name} /></label>
                <button type="submit">Save label</button>
                <p class="hint">Shown only in this app; this does not rename the Bluetooth device.</p>
              </form>`,
            )}
            <label>Metric
              <select .value=${this.selectedMetric} @change=${(event) => {
                this.selectedMetric = event.target.value;
              }}>
                ${METRICS.map((item) => html`<option value=${item.key}>${item.label}</option>`)}
              </select>
            </label>
          </div>
          ${
            stats
              ? html`
            <p>${readings.length} saved snapshot(s). ${metric.label}: latest ${format(stats.latest)} ${metric.unit},
              minimum ${format(stats.min)} ${metric.unit}, maximum ${format(stats.max)} ${metric.unit},
              average ${format(stats.average)} ${metric.unit}.</p>
            ${chart.length === 1 ? html`<p>One snapshot is available; a trend needs at least two.</p>` : ""}
            ${readings.length > chart.length ? html`<p>Graph shows the latest ${chart.length} snapshots. All ${readings.length} saved snapshots remain available below.</p>` : ""}
            <svg class="history-graph" viewBox="0 0 600 200" role="img" aria-label="${metric.label} over time. Exact values are in the table below.">
              <line x1="20" y1="180" x2="580" y2="180"></line>
              <polyline points=${points.join(" ")}></polyline>
              ${points.map((point) => {
                const [x, y] = point.split(",");
                return svg`<circle cx=${x} cy=${y} r="4"></circle>`;
              })}
            </svg>
            <p class="graph-range">${format(min)} to ${format(max)} ${metric.unit} · ${new Date(first).toLocaleString()} to ${new Date(last).toLocaleString()}</p>
            <details><summary>View all saved readings as a table</summary>
              <div class="table-scroll"><table><thead><tr><th scope="col">Time</th>${METRICS.map((item) => html`<th scope="col">${item.label} (${item.unit})</th>`)}<th scope="col">Battery (%)</th></tr></thead>
              <tbody>${[...readings].reverse().map((item) => html`<tr><td><time datetime=${item.updated}>${new Date(item.updated).toLocaleString()}</time></td>${METRICS.map(({ key }) => html`<td>${format(item[key])}</td>`)}<td>${item.battery === null ? "Unavailable" : format(item.battery)}</td></tr>`)}</tbody></table></div>
            </details>`
              : html`<p>No saved snapshots for this plant yet.</p>`
          }
        `
        }
      </section>`;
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
    const commit = document.querySelector('meta[name="flower-care-commit"]')?.content;
    const version = document.querySelector('meta[name="flower-care-version"]')?.content;
    const deployed = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit || "");
    const displayName = this.sensorDisplayName(this.sensorState.deviceId, name);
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
              ${busy ? "Reading your sensor..." : connected ? `Connected to ${displayName}` : canReconnect ? `Not connected to ${displayName}` : "Ready when you are"}</p>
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
                ? html`Read from ${displayName} at <time datetime=${reading.updated.toISOString()}>${reading.updated.toLocaleString()}</time>.
              Readings are snapshots, not continuous monitoring.`
                : "Real readings will appear here. No sample data is shown."
            }</p>
            <p>Sensor battery <strong>${number(reading?.battery)}${reading?.battery != null ? "%" : ""}</strong></p>
          </div>
        </section>
        ${this.renderHistory()}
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
              Readings stay in this browser's local storage.</li></ol>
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
      <footer>
        <span>Made for quieter plant care.</span>
        <a class="repo-link" href="https://github.com/DevSecNinja/flower-care-pwa" target="_blank" rel="noopener noreferrer">
          View source on GitHub <span>(opens in a new tab)</span>
        </a>
        <span>Local Bluetooth &middot; No accounts &middot; No tracking</span>
        <span>${version?.startsWith("__") ? "Local build" : version}
          ${
            deployed
              ? html`&middot; <a href="https://github.com/DevSecNinja/flower-care-pwa/commit/${commit}" target="_blank" rel="noopener noreferrer">${commit.slice(0, 7)} <span>(opens in a new tab)</span></a>`
              : ""
          }
        </span>
      </footer>
    `;
  }
}

customElements.define("flower-care", FlowerCare);
