import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeBattery, decodeMeasurements, Sensor, UUID } from "../src/sensor.js";

// Synthetic protocol examples, not payloads captured from the user's probe.
const bytes = (...values) => new DataView(Uint8Array.from(values).buffer);
const sample = () => bytes(0xab, 0xff, 0xee, 0x78, 0x56, 0x34, 0x12, 42, 0x34, 0x12, 0xff);

test("decodes signed tenths, 32-bit little-endian light, moisture and conductivity", () => {
  assert.deepEqual(decodeMeasurements(sample()), {
    temperature: -8.5,
    light: 0x12345678,
    moisture: 42,
    conductivity: 0x1234,
  });
  assert.deepEqual(decodeMeasurements(bytes(170, 0, 0, 86, 0, 0, 0, 0, 0, 0)), {
    temperature: 17,
    light: 86,
    moisture: 0,
    conductivity: 0,
  });
});

test("respects DataView offsets, zero values and field widths", () => {
  const buffer = new Uint8Array([99, 99, 0, 128, 99, 255, 255, 255, 255, 100, 255, 255, 99]);
  assert.deepEqual(decodeMeasurements(new DataView(buffer.buffer, 2, 10)), {
    temperature: -3276.8,
    light: 4294967295,
    moisture: 100,
    conductivity: 65535,
  });
  assert.equal(decodeBattery(bytes(0)), 0);
  assert.equal(decodeBattery(bytes(100, 0, 0)), 100);
});

test("rejects every truncated measurement and an empty battery response", () => {
  for (let length = 0; length < 10; length++) {
    assert.throws(() => decodeMeasurements(new DataView(new ArrayBuffer(length))), /incomplete/);
  }
  assert.throws(() => decodeBattery(bytes()), /empty battery/);
});

function fixture({ batteryError, serviceError, wait = async () => {}, connect } = {}) {
  const writes = [];
  let data = sample();
  let requests = 0;
  let disconnects = 0;
  const device = new EventTarget();
  device.id = "synthetic-sensor-a";
  device.name = "Flower care";
  const service = {
    async getCharacteristic(uuid) {
      if (uuid === UUID.control)
        return {
          async writeValueWithResponse(value) {
            writes.push([...value]);
          },
        };
      if (uuid === UUID.data)
        return {
          async readValue() {
            return data;
          },
        };
      assert.equal(uuid, UUID.battery);
      if (batteryError) throw new Error("Battery not available");
      return {
        async readValue() {
          return bytes(100);
        },
      };
    },
  };
  const server = {
    async getPrimaryService(uuid) {
      assert.equal(uuid, UUID.service);
      if (serviceError) throw serviceError;
      return service;
    },
  };
  device.gatt = {
    connected: false,
    async connect() {
      if (connect) await connect();
      this.connected = true;
      return server;
    },
    disconnect() {
      disconnects++;
      this.connected = false;
      device.dispatchEvent(new Event("gattserverdisconnected"));
    },
  };
  const sensor = new Sensor(
    {
      async requestDevice(options) {
        requests++;
        assert.deepEqual(options.optionalServices, [UUID.service]);
        assert.deepEqual(
          options.filters.map((filter) => filter.namePrefix),
          ["Flower care", "Flower Care", "HHCC"],
        );
        return device;
      },
    },
    () => {},
    wait,
  );
  return {
    sensor,
    device,
    writes,
    requests: () => requests,
    disconnects: () => disconnects,
    loseLink() {
      device.gatt.connected = false;
      device.dispatchEvent(new Event("gattserverdisconnected"));
    },
    setData(value) {
      data = value;
    },
  };
}

async function waitForMockStart(started, pending) {
  const result = await Promise.race([
    started.promise.then(() => "started"),
    pending.then(
      () => "settled",
      () => "settled",
    ),
  ]);
  assert.equal(result, "started", "The connection attempt settled before the mock handshake started.");
}

test("connects with proven UUIDs, enables live mode, waits, reads and refreshes", async () => {
  const waits = [];
  const { sensor, writes, disconnects } = fixture({ wait: async (ms) => waits.push(ms) });
  await sensor.connect();
  assert.equal(sensor.state.connected, true);
  assert.equal(sensor.state.reading.battery, 100);
  assert.equal(sensor.state.reading.temperature, -8.5);
  assert.ok(sensor.state.reading.updated instanceof Date);
  await sensor.refresh();
  assert.deepEqual(writes, [
    [0xa0, 0x1f],
    [0xa0, 0x1f],
  ]);
  assert.deepEqual(waits, [1000, 1000]);
  assert.equal(disconnects(), 0);
  assert.equal(sensor.state.connected, true);
});

test("battery failure preserves measurements and reports a partial success", async () => {
  const { sensor } = fixture({ batteryError: true });
  await sensor.connect();
  assert.equal(sensor.state.reading.moisture, 42);
  assert.equal(sensor.state.reading.battery, null);
  assert.match(sensor.state.warning, /battery unavailable/);
  assert.equal(sensor.state.error, "");
});

test("unsupported services clean up GATT and allow another attempt", async () => {
  const { sensor, device } = fixture({ serviceError: new Error("Unsupported service") });
  await sensor.connect();
  assert.equal(sensor.state.connected, false);
  assert.equal(device.gatt.connected, false);
  assert.equal(sensor.state.busy, false);
  assert.match(sensor.state.error, /Unsupported service/);
});

test("a missing GATT service is not mistaken for picker cancellation", async () => {
  const { sensor } = fixture({ serviceError: new DOMException("Service not found", "NotFoundError") });
  await sensor.connect();
  assert.match(sensor.state.error, /Service not found/);
  assert.doesNotMatch(sensor.state.error, /No sensor selected/);
});

test("a failed refresh retains the last complete reading and recovers", async () => {
  const { sensor, setData } = fixture();
  await sensor.connect();
  const previous = sensor.state.reading;
  setData(bytes(0));
  await sensor.refresh();
  assert.equal(sensor.state.reading, previous);
  assert.match(sensor.state.error, /incomplete/);
  assert.equal(sensor.state.busy, false);
  setData(sample());
  await sensor.refresh();
  assert.equal(sensor.state.error, "");
});

test("chooser cancellation and unavailable Bluetooth are actionable", async () => {
  const sensor = new Sensor(
    {
      async requestDevice() {
        throw new DOMException("Cancelled", "NotFoundError");
      },
    },
    () => {},
  );
  await sensor.connect();
  assert.match(sensor.state.error, /No sensor selected/);
  assert.equal(sensor.state.busy, false);
  const unsupported = new Sensor(undefined, () => {});
  await unsupported.connect();
  assert.match(unsupported.state.error, /Web Bluetooth is unavailable/);
});

test("serializes operations and discards a read disconnected during the sensor delay", async () => {
  let resume;
  const started = Promise.withResolvers();
  const { sensor, requests } = fixture({
    wait: () =>
      new Promise((resolve) => {
        started.resolve();
        resume = resolve;
      }),
  });
  const pending = sensor.connect();
  await waitForMockStart(started, pending);
  await sensor.connect();
  await sensor.refresh();
  assert.equal(requests(), 1);
  sensor.disconnect();
  resume();
  await pending;
  assert.equal(sensor.state.reading, null);
  assert.equal(sensor.state.connected, false);
  assert.equal(sensor.state.busy, false);
});

test("a connection resolving after disconnect is closed instead of resurrected", async () => {
  let resume;
  const started = Promise.withResolvers();
  const { sensor, device } = fixture({
    connect: () =>
      new Promise((resolve) => {
        started.resolve();
        resume = resolve;
      }),
  });
  const pending = sensor.connect();
  await waitForMockStart(started, pending);
  sensor.disconnect();
  resume();
  await pending;
  assert.equal(device.gatt.connected, false);
  assert.equal(sensor.state.connected, false);
  assert.equal(sensor.state.busy, false);
});

test("blocks same-device retry until a cancelled handshake has finished cleaning up", async () => {
  const handshake = Promise.withResolvers();
  const started = Promise.withResolvers();
  let attempts = 0;
  const { sensor, device, requests } = fixture({
    async connect() {
      if (++attempts === 1) {
        started.resolve();
        await handshake.promise;
      }
    },
  });
  const pending = sensor.connect();
  await started.promise;
  sensor.disconnect();
  assert.equal(sensor.state.busy, true);
  await sensor.connect();
  assert.equal(requests(), 1);
  handshake.resolve();
  await pending;
  assert.equal(device.gatt.connected, false);
  assert.equal(sensor.state.busy, false);
  await sensor.connect();
  assert.equal(requests(), 2);
  assert.equal(sensor.state.connected, true);
  assert.equal(device.gatt.connected, true);
  assert.equal(sensor.state.reading.battery, 100);
});

test("post-read link loss gives context, keeps the snapshot, and reconnects only on request", async () => {
  const { sensor, writes, requests, loseLink } = fixture();
  await sensor.connect();
  const previous = sensor.state.reading;
  loseLink();
  assert.equal(sensor.state.connected, false);
  assert.equal(sensor.state.busy, false);
  assert.equal(sensor.state.canReconnect, true);
  assert.equal(sensor.state.reading, previous);
  assert.match(sensor.state.warning, /The Bluetooth connection ended\./);
  assert.match(
    sensor.state.warning,
    /In the setup tested, a disconnect shortly after a successful reading can be expected/,
  );
  assert.match(sensor.state.warning, /cause is unknown/);
  assert.match(sensor.state.warning, /last reading stays on screen/);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(writes.length, 1);

  await sensor.reconnect();
  assert.equal(requests(), 1);
  assert.equal(writes.length, 2);
  assert.equal(sensor.state.connected, true);
  assert.equal(sensor.state.warning, "");
  assert.notEqual(sensor.state.reading, previous);
  assert.equal(sensor.state.deviceId, "synthetic-sensor-a");

  loseLink();
  assert.match(sensor.state.warning, /disconnect shortly after a successful reading can be expected/);
  assert.equal(sensor.state.reading.temperature, previous.temperature);
});

test("link loss before the first reading remains an unexpected-disconnect warning", async () => {
  let setup;
  setup = fixture({ wait: async () => setup.loseLink() });
  await setup.sensor.connect();
  assert.equal(setup.sensor.state.connected, false);
  assert.equal(setup.sensor.state.reading, null);
  assert.match(setup.sensor.state.warning, /ended unexpectedly/);
  assert.doesNotMatch(setup.sensor.state.warning, /can be expected/);
});

test("link loss before a reconnect reading is unexpected even when an older reading remains", async () => {
  let loseDuringRead = false;
  let setup;
  setup = fixture({
    wait: async () => {
      if (loseDuringRead) setup.loseLink();
    },
  });
  await setup.sensor.connect();
  const previous = setup.sensor.state.reading;
  setup.loseLink();
  loseDuringRead = true;
  await setup.sensor.reconnect();
  assert.equal(setup.sensor.state.reading, previous);
  assert.match(setup.sensor.state.warning, /ended unexpectedly/);
  assert.doesNotMatch(setup.sensor.state.warning, /can be expected/);
});

test("a user disconnect is not reported as link loss and stays reconnectable", async () => {
  const { sensor, requests } = fixture();
  await sensor.connect();
  sensor.disconnect();
  assert.match(sensor.state.warning, /^Disconnected\./);
  await sensor.reconnect();
  assert.equal(sensor.state.connected, true);
  assert.equal(requests(), 1);
});

test("a failed reconnect keeps the last reading and can be retried", async () => {
  let failure;
  const { sensor, loseLink } = fixture({
    async connect() {
      if (failure) throw failure;
    },
  });
  await sensor.connect();
  const previous = sensor.state.reading;
  loseLink();
  failure = new DOMException("Out of range", "NetworkError");
  await sensor.reconnect();
  assert.match(sensor.state.error, /Out of range/);
  assert.equal(sensor.state.connected, false);
  assert.equal(sensor.state.busy, false);
  assert.equal(sensor.state.reading, previous);
  failure = undefined;
  await sensor.reconnect();
  assert.equal(sensor.state.connected, true);
  assert.equal(sensor.state.error, "");
});

test("choosing the same sensor again keeps its last reading while a new handshake fails", async () => {
  const handshake = Promise.withResolvers();
  const started = Promise.withResolvers();
  let attempts = 0;
  const { sensor, loseLink } = fixture({
    async connect() {
      if (++attempts === 2) {
        started.resolve();
        await handshake.promise;
      }
    },
  });
  await sensor.connect();
  const previous = sensor.state.reading;
  loseLink();

  const pending = sensor.connect();
  await started.promise;
  assert.equal(sensor.state.busy, true);
  assert.equal(sensor.state.deviceId, "synthetic-sensor-a");
  assert.equal(sensor.state.reading, previous);

  handshake.reject(new DOMException("Connection unavailable", "NetworkError"));
  await pending;
  assert.equal(sensor.state.connected, false);
  assert.equal(sensor.state.busy, false);
  assert.equal(sensor.state.deviceId, "synthetic-sensor-a");
  assert.equal(sensor.state.reading, previous);
  assert.match(sensor.state.error, /Connection unavailable/);
});

test("a cancelled reconnect closes its late connection and keeps the last reading", async () => {
  const handshake = Promise.withResolvers();
  let attempts = 0;
  const { sensor, device, loseLink } = fixture({
    async connect() {
      if (++attempts === 2) await handshake.promise;
    },
  });
  await sensor.connect();
  const previous = sensor.state.reading;
  loseLink();
  const pending = sensor.reconnect();
  assert.equal(attempts, 2);
  sensor.disconnect();
  await sensor.reconnect();
  assert.equal(attempts, 2);
  handshake.resolve();
  await pending;
  assert.equal(device.gatt.connected, false);
  assert.equal(sensor.state.connected, false);
  assert.equal(sensor.state.busy, false);
  assert.equal(sensor.state.reading, previous);
});

test("cancelling the chooser keeps the previous sensor reconnectable", async () => {
  const { sensor, loseLink } = fixture();
  await sensor.connect();
  const previous = sensor.state.reading;
  loseLink();
  sensor.bluetooth = {
    async requestDevice() {
      throw new DOMException("Cancelled", "NotFoundError");
    },
  };
  await sensor.connect();
  assert.match(sensor.state.error, /No sensor selected/);
  assert.equal(sensor.state.reading, previous);
  assert.equal(sensor.state.deviceId, "synthetic-sensor-a");
  await sensor.reconnect();
  assert.equal(sensor.state.connected, true);
});

test("cancelling sensor selection keeps the active connection and reading", async () => {
  const { sensor, device, disconnects } = fixture();
  await sensor.connect();
  const previous = sensor.state.reading;
  sensor.bluetooth = {
    async requestDevice() {
      throw new DOMException("Cancelled", "NotFoundError");
    },
  };

  await sensor.connect();

  assert.equal(sensor.state.connected, true);
  assert.equal(sensor.state.busy, false);
  assert.equal(device.gatt.connected, true);
  assert.equal(disconnects(), 0);
  assert.equal(sensor.state.reading, previous);
  assert.match(sensor.state.error, /No sensor selected/);
});

test("a same-named replacement chosen during link loss gets its own identity and readings", async () => {
  const first = fixture();
  const second = fixture({ serviceError: new Error("Unsupported service") });
  second.device.id = "synthetic-sensor-b";
  const choice = Promise.withResolvers();
  const { sensor } = first;
  await sensor.connect();
  sensor.bluetooth = { requestDevice: () => choice.promise };
  const pending = sensor.connect();
  first.loseLink();
  assert.equal(sensor.state.busy, true);
  choice.resolve(second.device);
  await pending;
  assert.equal(sensor.state.name, "Flower care");
  assert.equal(sensor.state.deviceId, "synthetic-sensor-b");
  assert.equal(sensor.state.reading, null);
  assert.equal(sensor.state.warning, "");
  assert.match(sensor.state.error, /Unsupported service/);
});
