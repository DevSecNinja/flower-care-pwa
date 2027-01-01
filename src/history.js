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
}
