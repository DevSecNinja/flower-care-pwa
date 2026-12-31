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

export class Sensor {
  constructor(bluetooth, changed, wait = delay) {
    this.bluetooth = bluetooth;
    this.changed = changed;
    this.wait = wait;
    this.state = { connected: false, busy: false, name: "", reading: null, error: "", warning: "" };
    this.generation = 0;
    this.connecting = false;
  }

  update(patch) {
    this.state = { ...this.state, ...patch };
    this.changed(this.state);
  }

  release() {
    this.generation++;
    this.service = undefined;
    this.device?.removeEventListener("gattserverdisconnected", this.onDisconnect);
    if (this.device?.gatt?.connected) this.device.gatt.disconnect();
    this.device = undefined;
  }

  disconnect() {
    this.release();
    this.update({
      connected: false,
      busy: this.connecting,
      error: "",
      warning: "Disconnected. Connect again to take a reading.",
    });
  }

  async connect() {
    if (this.state.busy) return;
    if (!this.bluetooth) {
      this.update({ error: "Web Bluetooth is unavailable. Try Chrome or Edge on a supported platform over HTTPS." });
      return;
    }
    this.connecting = true;
    this.update({ busy: true, error: "", warning: "" });
    let generation = this.generation;
    let choosing = true;
    try {
      const selected = await this.bluetooth.requestDevice({
        filters: [{ namePrefix: "Flower care" }, { namePrefix: "Flower Care" }, { namePrefix: "HHCC" }],
        optionalServices: [UUID.service],
      });
      choosing = false;
      if (generation !== this.generation) return;
      this.release();
      generation = this.generation;
      this.device = selected;
      this.update({ connected: false, name: selected.name || "Plant sensor", reading: null });
      this.onDisconnect = () => this.disconnect();
      selected.addEventListener("gattserverdisconnected", this.onDisconnect);
      if (!selected.gatt) throw new Error("This device does not offer a Bluetooth GATT server.");
      const server = await selected.gatt.connect();
      if (generation !== this.generation) {
        if (selected.gatt.connected) selected.gatt.disconnect();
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
        generation = this.generation;
        this.update({ connected: false });
      }
      this.update({
        error:
          error.name === "NotFoundError" && choosing
            ? "No sensor selected. Choose Connect sensor to try again."
            : `Unable to read the sensor: ${error.message}`,
      });
    } finally {
      this.connecting = false;
      this.update({ busy: false });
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
