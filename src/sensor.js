export const UUID = {
  service: "00001204-0000-1000-8000-00805f9b34fb",
  control: "00001a00-0000-1000-8000-00805f9b34fb",
  data: "00001a01-0000-1000-8000-00805f9b34fb",
  battery: "00001a02-0000-1000-8000-00805f9b34fb",
};

export function decodeMeasurements(data) {
  if (data.byteLength < 10)
    throw new Error("The sensor returned an incomplete measurement (expected at least 10 bytes).");
  return {
    temperature: data.getInt16(0, true) / 10,
    light: data.getUint32(3, true),
    moisture: data.getUint8(7),
    conductivity: data.getUint16(8, true),
  };
}

export function decodeBattery(data) {
  if (data.byteLength < 1) throw new Error("The sensor returned an empty battery reading.");
  return data.getUint8(0);
}

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const POST_READ_DISCONNECT_WINDOW_MS = 15_000;

export class Sensor {
  constructor(bluetooth, changed, wait = delay) {
    this.bluetooth = bluetooth;
    this.changed = changed;
    this.wait = wait;
    this.state = {
      connected: false,
      busy: false,
      canReconnect: false,
      deviceId: "",
      name: "",
      reading: null,
      error: "",
      warning: "",
    };
    this.generation = 0;
    this.connecting = false;
    this.choosing = false;
  }

  update(patch) {
    this.state = { ...this.state, ...patch };
    this.changed(this.state);
  }

  // Ends the live link but keeps the granted device, so it can be reconnected without the chooser.
  release() {
    this.generation++;
    this.service = undefined;
    this.device?.removeEventListener("gattserverdisconnected", this.onLinkLost);
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
  }

  disconnect() {
    this.release();
    this.update({
      connected: false,
      busy: this.connecting,
      error: "",
      warning: this.state.canReconnect
        ? "Disconnected. Choose Reconnect to take another reading."
        : "Disconnected. Connect a sensor to take a reading.",
    });
  }

  linkLost() {
    const { generation } = this;
    const timeSinceReading =
      this.lastMeasurementAt === undefined ? Infinity : performance.now() - this.lastMeasurementAt;
    const recentlyRead = timeSinceReading >= 0 && timeSinceReading <= POST_READ_DISCONNECT_WINDOW_MS;
    this.release();
    // A pending chooser belongs to the next connection, so losing the old link must not cancel it.
    if (this.choosing) this.generation = generation;
    this.update({
      connected: false,
      busy: this.connecting,
      error: "",
      warning: recentlyRead
        ? "The Bluetooth connection ended unexpectedly. In this setup, a disconnect shortly after a reading is an expected possibility with some Flower Care sensors; the cause is unconfirmed. Your last reading stays on screen; choose Reconnect for another."
        : "The Bluetooth connection ended unexpectedly. Choose Reconnect to try again.",
    });
  }

  async connect() {
    if (this.state.busy) return;
    if (!this.bluetooth) {
      this.update({ error: "Web Bluetooth is unavailable. Try Chrome or Edge on a supported platform over HTTPS." });
      return;
    }
    this.connecting = true;
    this.choosing = true;
    this.update({ busy: true, error: "", warning: "" });
    const generation = this.generation;
    try {
      const selected = await this.bluetooth.requestDevice({
        filters: [{ namePrefix: "Flower care" }, { namePrefix: "Flower Care" }, { namePrefix: "HHCC" }],
        optionalServices: [UUID.service],
      });
      this.choosing = false;
      if (generation !== this.generation) return;
      this.release();
      this.device = selected;
      this.update({
        connected: false,
        canReconnect: Boolean(selected.gatt),
        deviceId: selected.id,
        name: selected.name || "Plant sensor",
        reading: selected.id === this.state.deviceId ? this.state.reading : null,
        warning: "",
      });
      await this.open();
    } catch (error) {
      if (generation !== this.generation) return;
      this.update({
        error:
          error.name === "NotFoundError"
            ? "No sensor selected. Choose a sensor to try again."
            : `Unable to choose a sensor: ${error.message}`,
      });
    } finally {
      this.choosing = false;
      this.connecting = false;
      this.update({ busy: false });
    }
  }

  async reconnect() {
    if (this.state.busy || this.state.connected || !this.state.canReconnect) return;
    this.connecting = true;
    this.update({ busy: true, error: "", warning: "" });
    try {
      await this.open();
    } finally {
      this.connecting = false;
      this.update({ busy: false });
    }
  }

  async open() {
    const { device, generation } = this;
    this.lastMeasurementAt = undefined;
    try {
      if (!device.gatt) throw new Error("This device does not offer a Bluetooth GATT server.");
      this.onLinkLost = () => this.linkLost();
      device.addEventListener("gattserverdisconnected", this.onLinkLost);
      const server = await device.gatt.connect();
      if (generation !== this.generation) {
        if (device.gatt.connected) device.gatt.disconnect();
        return;
      }
      const service = await server.getPrimaryService(UUID.service);
      if (generation !== this.generation) return;
      this.service = service;
      this.update({ connected: true });
      await this.read(generation);
    } catch (error) {
      if (generation !== this.generation) return;
      if (!this.service) {
        this.release();
        this.update({ connected: false });
      }
      this.update({ error: `Unable to read the sensor: ${error.message}` });
    }
  }

  async refresh() {
    if (this.state.busy || !this.state.connected || !this.service) return;
    const generation = this.generation;
    this.update({ busy: true, error: "", warning: "" });
    try {
      await this.read(generation);
    } catch (error) {
      if (generation === this.generation) this.update({ error: `Unable to read the sensor: ${error.message}` });
    } finally {
      if (generation === this.generation) this.update({ busy: false });
    }
  }

  async read(generation) {
    const service = this.service;
    const control = await service.getCharacteristic(UUID.control);
    if (generation !== this.generation) return;
    await control.writeValueWithResponse(new Uint8Array([0xa0, 0x1f]));
    await this.wait(1000);
    if (generation !== this.generation) return;
    const data = await (await service.getCharacteristic(UUID.data)).readValue();
    if (generation !== this.generation) return;
    const reading = { ...decodeMeasurements(data), battery: null, updated: new Date() };
    this.lastMeasurementAt = performance.now();
    this.update({ reading });
    try {
      const battery = decodeBattery(await (await service.getCharacteristic(UUID.battery)).readValue());
      if (generation === this.generation) this.update({ reading: { ...reading, battery } });
    } catch (error) {
      if (generation === this.generation)
        this.update({ warning: `Measurements read, but battery unavailable: ${error.message}` });
    }
  }
}
