export const HISTORY_KEY = "flower-care-history-v1";

export const METRICS = [
  { key: "moisture", label: "Soil moisture", unit: "%" },
  { key: "temperature", label: "Temperature", unit: "°C" },
  { key: "light", label: "Light", unit: "lux" },
  { key: "conductivity", label: "Soil conductivity", unit: "µS/cm" },
];

function validHistory(value) {
  return (
    value &&
    value.version === 1 &&
    Array.isArray(value.sensors) &&
    new Set(value.sensors.map((sensor) => sensor?.id)).size === value.sensors.length &&
    new Set(value.sensors.flatMap((sensor) => sensor?.aliases || [])).size ===
      value.sensors.reduce(
        (count, sensor) => count + (Array.isArray(sensor?.aliases) ? sensor.aliases.length : 0),
        0,
      ) &&
    value.sensors.every(
      (sensor) =>
        sensor &&
        typeof sensor.id === "string" &&
        sensor.id.length > 0 &&
        typeof sensor.name === "string" &&
        typeof sensor.label === "string" &&
        Array.isArray(sensor.aliases) &&
        sensor.aliases.length > 0 &&
        sensor.aliases.every((alias) => typeof alias === "string" && alias.length > 0) &&
        (sensor.clears === undefined || (Number.isInteger(sensor.clears) && sensor.clears >= 0)) &&
        Array.isArray(sensor.readings) &&
        new Set(sensor.readings.map((reading) => JSON.stringify([reading?.deviceId, reading?.updated]))).size ===
          sensor.readings.length &&
        sensor.readings.every(
          (reading) =>
            reading &&
            typeof reading.deviceId === "string" &&
            sensor.aliases.includes(reading.deviceId) &&
            typeof reading.updated === "string" &&
            Number.isFinite(Date.parse(reading.updated)) &&
            METRICS.every(({ key }) => typeof reading[key] === "number" && Number.isFinite(reading[key])) &&
            (reading.battery === null || (typeof reading.battery === "number" && Number.isFinite(reading.battery))),
        ),
    )
  );
}

export function statistics(readings, key) {
  if (!readings.length) return null;
  const values = readings.map((reading) => reading[key]);
  return {
    min: values.reduce((a, b) => Math.min(a, b)),
    max: values.reduce((a, b) => Math.max(a, b)),
    average: values.reduce((sum, value) => sum + value, 0) / values.length,
    latest: readings[readings.length - 1][key],
  };
}

export function historySeries(sensors, selectedPlants, range, now = Date.now()) {
  const start = range === "all" ? -Infinity : now - Number(range) * 24 * 60 * 60 * 1000;
  return sensors
    .filter((sensor) => selectedPlants.has(sensor.id))
    .map((sensor) => ({
      sensor,
      readings: sensor.readings
        .filter(
          (reading) => range === "all" || (Date.parse(reading.updated) >= start && Date.parse(reading.updated) <= now),
        )
        .toSorted((a, b) => Date.parse(a.updated) - Date.parse(b.updated)),
    }));
}

function valueScale(low, high, key) {
  if (low === high) {
    const half = Math.max(Math.abs(low) * 0.05, 2);
    low = low >= 0 ? Math.max(0, low - half) : low - half;
    high += half;
  }
  // Never step finer than the sensor resolves.
  const raw = Math.max((high - low) / 5, key === "temperature" ? 0.1 : 1);
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const step =
    magnitude * [1, 2, 2.5, 5, 10].find((nice) => nice * magnitude >= raw && (magnitude > 1 || nice !== 2.5));
  const round = (value) => Math.round(value * 1000) / 1000;
  const bottom = Math.floor(round(low / step));
  const top = Math.ceil(round(high / step));
  return { step, values: Array.from({ length: top - bottom + 1 }, (_, i) => round((bottom + i) * step)) };
}

const SECOND = 1000;
const DAY = 24 * 60 * 60 * SECOND;
const CLOCK_STEPS = [1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 10800, 21600, 43200].map(
  (seconds) => seconds * SECOND,
);
const DAY_STEPS = [1, 2, 5, 7, 14, 30, 60, 90, 180, 365, 730, 1825, 3650];

// Ticks fall on round local times; day steps follow the calendar across daylight-saving changes.
function timeScale(first, last, maxTicks) {
  const target = (last - first) / (maxTicks - 1);
  const clockStep = CLOCK_STEPS.find((step) => step >= target);
  const days = clockStep ? 0 : DAY_STEPS.find((step) => step * DAY >= target) || Math.ceil(target / DAY);
  const date = new Date(first);
  date.setHours(0, 0, 0, 0);
  if (clockStep) date.setTime(date.getTime() + Math.ceil((first - date.getTime()) / clockStep) * clockStep);
  else if (date.getTime() < first) date.setDate(date.getDate() + 1);
  const times = [];
  while (first !== last && date.getTime() <= last) {
    times.push(date.getTime());
    if (clockStep) date.setTime(date.getTime() + clockStep);
    else date.setDate(date.getDate() + days);
  }
  return { step: clockStep || days * DAY, times: times.length ? times : [first] };
}

export function chartGeometry(series, key, width = 720) {
  let min = Infinity;
  let max = -Infinity;
  let first = Infinity;
  let last = -Infinity;
  for (const { readings } of series) {
    for (const reading of readings) {
      min = Math.min(min, reading[key]);
      max = Math.max(max, reading[key]);
      first = Math.min(first, Date.parse(reading.updated));
      last = Math.max(last, Date.parse(reading.updated));
    }
  }
  if (first === Infinity) return null;
  const values = valueScale(min, max, key);
  min = values.values[0];
  max = values.values.at(-1);
  const plot = { left: 74, right: width - 40, top: 30, bottom: 190 };
  const x = (time) =>
    first === last
      ? (plot.left + plot.right) / 2
      : plot.left + ((plot.right - plot.left) * (time - first)) / (last - first);
  const y = (value) => plot.bottom - ((plot.bottom - plot.top) * (value - min)) / (max - min);
  const time = timeScale(first, last, Math.max(3, Math.floor((plot.right - plot.left) / 90)));
  return {
    min,
    max,
    first,
    last,
    plot,
    yStep: values.step,
    yTicks: values.values.map((value) => ({ value, y: y(value) })),
    xStep: time.step,
    xTicks: time.times.map((value) => ({ time: value, x: x(value) })),
    series: series.map(({ sensor, readings }) => ({
      sensor,
      points: readings.map((reading) => ({ reading, x: x(Date.parse(reading.updated)), y: y(reading[key]) })),
    })),
  };
}

export class History {
  constructor(storage, makeId = () => crypto.randomUUID(), locks = globalThis.navigator?.locks) {
    this.storage = storage;
    this.makeId = makeId;
    this.locks = locks;
  }

  load() {
    const raw = this.storage.getItem(HISTORY_KEY);
    if (raw === null) return { version: 1, sensors: [] };
    let history;
    try {
      history = JSON.parse(raw);
    } catch {
      throw new Error("Saved history is unreadable. It has not been overwritten.");
    }
    if (!validHistory(history)) throw new Error("Saved history has an unexpected format. It has not been overwritten.");
    return history;
  }

  async update(operation) {
    if (!this.locks?.request) {
      throw new Error("Safe local history updates require browser Web Locks. No changes were saved.");
    }
    return this.locks.request(HISTORY_KEY, operation);
  }

  // Records how often the plant was cleared when a reading is measured, so saving can reject readings from
  // before a later clear. A battery update reuses its measurement's Date object and keeps that measurement's count;
  // a new measurement gets a new Date even when the clock repeats a time.
  stamp(deviceId, reading) {
    const last = this.lastStamp;
    // Unstamped readings, such as those from a sensor not yet linked to a plant, are treated as current.
    let clears;
    if (last?.deviceId === deviceId && last.updated === reading.updated) clears = last.clears;
    else {
      try {
        const sensor = this.load().sensors.find((item) => item.aliases.includes(deviceId));
        clears = sensor ? (sensor.clears ?? 0) : undefined;
      } catch {
        // Saving reports unreadable history.
      }
    }
    this.lastStamp = { deviceId, updated: reading.updated, clears };
    return { ...reading, clears };
  }

  save(deviceId, name, readings, plantId, label = "") {
    return this.update(() => this.saveLocked(deviceId, name, readings, plantId, label));
  }

  saveLocked(deviceId, name, readings, plantId, label) {
    const history = this.load();
    let sensor = history.sensors.find((item) => item.aliases.includes(deviceId));
    if (!sensor) {
      if (plantId === undefined) throw new Error("Choose where to save this sensor's readings first.");
      if (plantId === null) {
        sensor = { id: this.makeId(), aliases: [], name, label: label.trim(), readings: [] };
        history.sensors.push(sensor);
      } else {
        sensor = history.sensors.find((item) => item.id === plantId);
        if (!sensor) throw new Error("The selected plant is no longer in saved history.");
      }
      sensor.aliases.push(deviceId);
    }
    for (const reading of readings) {
      // Readings measured before a clear, such as a late battery update, must not bring cleared history back.
      if (reading.clears !== undefined && reading.clears < (sensor.clears ?? 0)) continue;
      const snapshot = {
        deviceId,
        updated: reading.updated.toISOString(),
        ...Object.fromEntries(METRICS.map(({ key }) => [key, reading[key]])),
        battery: reading.battery,
      };
      const index = sensor.readings.findIndex(
        (item) => item.deviceId === deviceId && item.updated === snapshot.updated,
      );
      if (index < 0) sensor.readings.push(snapshot);
      else {
        snapshot.battery ??= sensor.readings[index].battery;
        sensor.readings[index] = snapshot;
      }
    }
    sensor.name = name;
    if (!validHistory(history)) throw new Error("The reading has an unexpected format and was not saved.");
    this.storage.setItem(HISTORY_KEY, JSON.stringify(history));
    // A reading from a sensor that was not yet linked takes the plant's count once saved, so its battery update
    // cannot restore it after a clear.
    const last = this.lastStamp;
    if (last?.deviceId === deviceId && last.clears === undefined && readings.some((r) => r.updated === last.updated)) {
      last.clears = sensor.clears ?? 0;
    }
    return history;
  }

  rename(deviceId, label) {
    return this.update(() => this.renameLocked(deviceId, label));
  }

  renameLocked(deviceId, label) {
    const history = this.load();
    const sensor = history.sensors.find((item) => item.id === deviceId);
    if (!sensor) throw new Error("This sensor is no longer in saved history.");
    sensor.label = label.trim();
    this.storage.setItem(HISTORY_KEY, JSON.stringify(history));
    return history;
  }

  clearReadings(plantId) {
    return this.update(() => this.clearReadingsLocked(plantId));
  }

  // Keeps the plant, its label and its sensor IDs so the same probe keeps saving here.
  clearReadingsLocked(plantId) {
    const history = this.load();
    const sensor = history.sensors.find((item) => item.id === plantId);
    if (!sensor) throw new Error("This plant is no longer in saved history.");
    // A clear count instead of a time cutoff keeps this correct when the device clock changes.
    sensor.clears = (sensor.clears ?? 0) + 1;
    sensor.readings = [];
    this.storage.setItem(HISTORY_KEY, JSON.stringify(history));
    return history;
  }
}
