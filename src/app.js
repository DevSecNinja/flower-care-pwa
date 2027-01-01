import { html, LitElement, svg } from "lit";
import { guard } from "lit/directives/guard.js";
import { keyed } from "lit/directives/keyed.js";
import { repeat } from "lit/directives/repeat.js";
import { chartGeometry, History, historySeries, METRICS, statistics } from "./history.js";
import { Sensor } from "./sensor.js";
import "./style.css";

const NUMBER_FORMAT = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const format = (value) => NUMBER_FORMAT.format(value);

class FlowerCare extends LitElement {
  static properties = {
    sensorState: { state: true },
    offline: { state: true },
    offlineReady: { state: true },
    offlineMessage: { state: true },
    installPrompt: { state: true },
    savedHistory: { state: true },
    selectedPlant: { state: true },
    selectedPlants: { state: true },
    historyRange: { state: true },
    activeSnapshot: { state: true },
    chartWidth: { state: true },
    storageError: { state: true },
    pendingDevices: { state: true },
    historyMessage: { state: true },
    clearingPlant: { state: true },
  };

  constructor() {
    super();
    this.savedHistory = { version: 1, sensors: [] };
    this.selectedPlant = "";
    this.selectedPlants = new Set();
    this.historyRange = "all";
    this.activeSnapshot = null;
    this.chartWidth = 720;
    // Draw charts at their rendered width so labels stay readable and tick counts fit.
    this.chartResize = new globalThis.ResizeObserver(([entry]) => {
      const width = Math.round(entry.contentRect.width);
      if (width) this.chartWidth = Math.max(280, width);
    });
    this.storageError = "";
    this.historyMessage = "";
    this.pendingDevices = new Map();
    this.savingDevices = new Set();
    this.lastReading = null;
    try {
      this.history = new History(window.localStorage);
      this.savedHistory = this.history.load();
      this.selectedPlant = this.savedHistory.sensors[0]?.id || "";
      this.selectedPlants = new Set(this.savedHistory.sensors.map((sensor) => sensor.id));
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
    const snapshot = this.history ? this.history.stamp(deviceId, reading) : reading;
    if (index < 0) entry.readings.push(snapshot);
    else entry.readings[index] = snapshot;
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
        this.selectedPlants = new Set([...this.selectedPlants, this.selectedPlant]);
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
    this.historyMessage = "";
    try {
      this.savedHistory = await this.history.rename(this.selectedPlant, new FormData(event.currentTarget).get("label"));
      this.storageError = "";
    } catch (error) {
      this.storageError = `Could not save the plant label: ${error.message}`;
    }
  }

  async confirmClearHistory(plantId) {
    this.clearingPlant = plantId;
    this.historyMessage = "";
    await this.updateComplete;
    const dialog = this.querySelector(".confirm-clear");
    if (dialog.open) return;
    // Escape keeps the previous returnValue, so reset it to treat Escape as Cancel.
    dialog.returnValue = "";
    dialog.showModal();
  }

  async clearHistoryClosed(event) {
    const plantId = this.clearingPlant;
    this.clearingPlant = undefined;
    if (event.currentTarget.returnValue !== "clear" || !plantId) return;
    try {
      this.savedHistory = await this.history.clearReadings(plantId);
      this.activeSnapshot = null;
      this.storageError = "";
      const sensors = this.savedHistory.sensors;
      const sensor = sensors.find((item) => item.id === plantId);
      this.historyMessage = `History cleared for ${this.plantName(sensor, sensors.indexOf(sensor))}. If this sensor now monitors a different plant, update its name.`;
      await this.updateComplete;
      if (this.selectedPlant === plantId) this.querySelector('.history-controls input[name="label"]')?.focus();
    } catch (error) {
      this.storageError = `Could not clear the plant history: ${error.message}`;
    }
  }

  plantName(sensor, index) {
    return `${sensor.label || sensor.name || "Plant sensor"} (plant ${index + 1})`;
  }

  sensorDisplayName(deviceId, name) {
    return this.savedHistory.sensors.find((item) => item.aliases.includes(deviceId))?.label || name || "Plant sensor";
  }

  plantStyle(sensor) {
    const index = this.savedHistory.sensors.findIndex((item) => item.id === sensor.id);
    const colors = ["#245b47", "#a34222", "#315fa0", "#78459a", "#796000", "#00747b"];
    return {
      color: colors[index % colors.length],
      dash: index < colors.length ? "" : `${4 + Math.floor(index / colors.length) * 2} 4`,
    };
  }

  pointLabel(metric, sensor, reading) {
    const name = this.plantName(sensor, this.savedHistory.sensors.indexOf(sensor));
    return `${name}, ${new Date(reading.updated).toLocaleString()}: ${format(reading[metric.key])} ${metric.unit}`;
  }

  renderHistoryGraph(metric, series) {
    const active = series.find(
      ({ sensor, readings }) =>
        sensor.id === this.activeSnapshot?.plantId && readings.includes(this.activeSnapshot.reading),
    );
    return html`
      <article class="history-chart" aria-labelledby="chart-${metric.key}">
        <h3 id="chart-${metric.key}">${metric.label} (${metric.unit})</h3>
        ${
          series.some(({ readings }) => readings.length)
            ? html`
          ${guard([series], () => this.renderChart(metric, series))}
          <p class="graph-reading" role="status">${active ? this.pointLabel(metric, active.sensor, this.activeSnapshot.reading) : "Hover, focus, or tap a point for its exact date and value."}</p>
          ${series.some(({ readings }) => readings.length === 1) ? html`<p class="hint">Plants with one snapshot show a single point; a trend needs at least two.</p>` : ""}`
            : html`<p>${series.length ? "No saved snapshots in this period." : "Select at least one plant to view its history."}</p>`
        }
      </article>`;
  }

  renderChart(metric, series) {
    const width = this.chartWidth;
    const chart = chartGeometry(series, metric.key, width);
    const tickLabel = (value) =>
      value.toLocaleString(undefined, {
        minimumFractionDigits: Number.isInteger(chart.yStep) ? 0 : 1,
        maximumFractionDigits: 2,
      });
    const clock = chart.xStep < 24 * 60 * 60 * 1000;
    const multiYear = new Date(chart.first).getFullYear() !== new Date(chart.last).getFullYear();
    const name = (sensor) => this.plantName(sensor, this.savedHistory.sensors.indexOf(sensor));
    return html`
          <ul class="graph-legend" aria-label="${metric.label} plant legend">
            ${series.map(({ sensor, readings }) => {
              const style = this.plantStyle(sensor);
              const stats = statistics(readings, metric.key);
              return html`<li>
                <svg width="32" height="12" aria-hidden="true"><line x1="0" y1="6" x2="32" y2="6" stroke=${style.color} stroke-width="3" stroke-dasharray=${style.dash}></line></svg>
                <span><strong>${name(sensor)}</strong>:
                  ${stats ? html`latest ${format(stats.latest)}, min ${format(stats.min)}, max ${format(stats.max)}, average ${format(stats.average)} ${metric.unit}` : "No snapshots in this period"}
                </span>
              </li>`;
            })}
          </ul>
          <div class="graph-scroll">
            <svg class="history-graph" viewBox="0 0 ${width} 250" role="group" aria-label="${metric.label} over time. Focus or select a point for its exact reading.">
              ${chart.yTicks.map(
                ({ value, y }) => svg`
                  <line x1=${chart.plot.left} y1=${y} x2=${chart.plot.right} y2=${y}></line>
                  <text class="y-tick" x=${chart.plot.left - 10} y=${y + 4} text-anchor="end">${tickLabel(value)}</text>`,
              )}
              ${chart.xTicks.map(({ time, x }) => {
                const date = new Date(time);
                const day = date.toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  year: multiYear ? "numeric" : undefined,
                });
                const seconds = chart.xStep < 60 * 1000 ? "2-digit" : undefined;
                return svg`
                  <line x1=${x} y1=${chart.plot.bottom} x2=${x} y2=${chart.plot.bottom + 6}></line>
                  <text class="x-tick" x=${x} y="215" text-anchor="middle">${clock ? date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: seconds }) : day}</text>
                  ${clock ? svg`<text x=${x} y="234" text-anchor="middle">${day}</text>` : ""}`;
              })}
              ${chart.series.map(({ sensor, points }) => {
                const style = this.plantStyle(sensor);
                return svg`
                  <polyline points=${points.map(({ x, y }) => `${x},${y}`).join(" ")} stroke=${style.color} stroke-dasharray=${style.dash}></polyline>
                  ${points.map(({ x, y, reading }) => {
                    const select = () => {
                      this.activeSnapshot = { plantId: sensor.id, reading };
                    };
                    const label = this.pointLabel(metric, sensor, reading);
                    return svg`<circle cx=${x} cy=${y} r="5" fill=${style.color}
                      tabindex="0" role="button" aria-label=${label}
                      @mouseenter=${select} @focus=${select} @click=${select}
                      @keydown=${(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          select();
                        }
                      }}><title>${label}</title></circle>`;
                  })}`;
              })}
            </svg>
          </div>`;
  }

  renderHistoryRows(series) {
    const sensors = this.savedHistory.sensors;
    return series
      .flatMap(({ sensor, readings }) => readings.map((reading) => ({ sensor, reading })))
      .toSorted((a, b) => Date.parse(b.reading.updated) - Date.parse(a.reading.updated))
      .map(
        ({ sensor, reading }) =>
          html`<tr><th scope="row">${this.plantName(sensor, sensors.indexOf(sensor))}</th><td><time datetime=${reading.updated}>${new Date(reading.updated).toLocaleString()}</time></td>${METRICS.map(({ key }) => html`<td>${format(reading[key])}</td>`)}<td>${reading.battery === null ? "Unavailable" : format(reading.battery)}</td></tr>`,
      );
  }

  renderHistory() {
    const sensors = this.savedHistory.sensors;
    const sensor = sensors.find((item) => item.id === this.selectedPlant);
    // The dialog describes the plant captured when it opened, even if the editor selection changes meanwhile.
    const clearing = sensors.find((item) => item.id === this.clearingPlant) || sensor;
    const series = this.series;
    const snapshotCount = series.reduce((total, { readings }) => total + readings.length, 0);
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
            <label>Plant to edit
              <select @change=${(event) => {
                this.selectedPlant = event.target.value;
                this.historyMessage = "";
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
            <div class="clear-history">
              <button type="button" class="danger" ?disabled=${!sensor.readings.length}
                @click=${() => this.confirmClearHistory(sensor.id)}>Clear history</button>
              <p class="hint">${sensor.readings.length ? "For when this sensor moves to another plant." : "This plant has no saved snapshots."}</p>
            </div>
            <dialog class="confirm-clear" aria-labelledby="clear-title" aria-describedby="clear-description"
              @close=${this.clearHistoryClosed}>
              <form method="dialog">
                <h3 id="clear-title">Clear history for ${this.plantName(clearing, sensors.indexOf(clearing))}?</h3>
                <p id="clear-description">This permanently removes ${clearing.readings.length} saved snapshot(s) for this plant
                  from this browser. It cannot be undone, and no backup is kept. The plant name and its sensor stay, so new
                  readings from this sensor keep saving here. Other plants are not affected.</p>
                <div class="dialog-buttons">
                  <button type="submit" value="cancel" autofocus>Cancel</button>
                  <button type="submit" value="clear" class="danger">Clear history</button>
                </div>
              </form>
            </dialog>
          </div>
          <p class="history-message" role="status">${this.historyMessage}</p>
          <fieldset class="plant-selection">
            <legend>Plants to compare</legend>
            ${sensors.map(
              (item, index) => html`
              <label><input type="checkbox" .checked=${this.selectedPlants.has(item.id)} @change=${(event) => {
                const selected = new Set(this.selectedPlants);
                if (event.target.checked) selected.add(item.id);
                else selected.delete(item.id);
                this.selectedPlants = selected;
                this.activeSnapshot = null;
              }} />${this.plantName(item, index)}</label>`,
            )}
          </fieldset>
          <div class="history-controls" role="group" aria-label="History period">
            ${[
              ["7", "7 days"],
              ["30", "30 days"],
              ["all", "All history"],
            ].map(
              ([range, label]) => html`
              <button type="button" aria-pressed=${this.historyRange === range} @click=${() => {
                this.historyRange = range;
                this.activeSnapshot = null;
              }}>${label}</button>`,
            )}
          </div>
          <p>${snapshotCount} saved snapshot(s) for the selected plants and period.
            Lines connect saved snapshots, not continuous measurements. Each graph has its own value scale.
            Hover, focus, or tap points for exact readings, or use the table below.</p>
          ${METRICS.map((metric) => this.renderHistoryGraph(metric, series))}
          <details><summary>View saved readings as a table</summary>
            <p>Select All history to see every saved reading for the selected plants.</p>
            <div class="table-scroll"><table>
              <caption>Selected plants, ${this.historyRange === "all" ? "all history" : `past ${this.historyRange} days`}. Newest first.</caption>
              <thead><tr><th scope="col">Plant</th><th scope="col">Time</th>${METRICS.map((item) => html`<th scope="col">${item.label} (${item.unit})</th>`)}<th scope="col">Battery (%)</th></tr></thead>
              <tbody>${guard([series], () => this.renderHistoryRows(series))}</tbody>
            </table></div>
            ${snapshotCount ? "" : html`<p>No saved readings for this selection.</p>`}
          </details>
        `
        }
      </section>`;
  }

  createRenderRoot() {
    return this;
  }

  willUpdate(changed) {
    // Selecting a point must not rebuild the charts and table, which grow with the saved history.
    if (changed.size === 1 && changed.has("activeSnapshot")) return;
    this.series = historySeries(this.savedHistory.sensors, this.selectedPlants, this.historyRange);
  }

  updated() {
    const graph = this.querySelector(".graph-scroll");
    if (graph === this.observedGraph) return;
    this.chartResize.disconnect();
    this.observedGraph = graph;
    if (graph) this.chartResize.observe(graph);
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
    this.chartResize.disconnect();
    this.observedGraph = undefined;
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
