import assert from "node:assert/strict";
import { test } from "node:test";
import { HISTORY_KEY, History, statistics } from "../src/history.js";

function fixture() {
  const data = new Map();
  const storage = {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  };
  let queue = Promise.resolve();
  const locks = {
    request: (_name, operation) => {
      const result = queue.then(operation);
      queue = result.catch(() => {});
      return result;
    },
  };
  let id = 0;
  return { data, storage, locks, history: new History(storage, () => `id-${++id}`, locks) };
}

function reading(updated = new Date("2026-01-01T12:00:00Z")) {
  return { updated, moisture: 0, temperature: 17, light: 0, conductivity: 0, battery: null };
}

test("persists separate same-name sensors, reloads, and explicitly associates changed IDs", async () => {
  const { storage, history } = fixture();
  const first = await history.save("device-a", "Flower care", [reading()], null, " Fern ");
  const plant = first.sensors[0].id;
  await history.save("device-b", "Flower care", [reading()], null, "Monstera");
  await assert.rejects(history.save("device-c", "Flower care", [reading()]), /Choose/);
  const result = await history.save("device-c", "Flower care", [reading(new Date("2026-01-02T12:00:00Z"))], plant);
  assert.equal(result.sensors.length, 2);
  assert.deepEqual(result.sensors[0].aliases, ["device-a", "device-c"]);
  assert.equal(result.sensors[0].label, "Fern");
  assert.equal(result.sensors[1].label, "Monstera");
  assert.equal(result.sensors[0].readings.length, 2);
  assert.equal(result.sensors[1].readings.length, 1);
  assert.equal(result.sensors[0].readings[0].moisture, 0);
  assert.equal(result.sensors[0].readings[0].light, 0);
  const reloaded = new History(storage).load();
  assert.deepEqual(reloaded, result);
  assert.equal((await history.rename(plant, " Fern ")).sensors[0].label, "Fern");
});

test("measurement and battery callbacks update one snapshot, including battery zero", async () => {
  const { history } = fixture();
  const initial = reading();
  await history.save("device-a", "Flower care", [initial], null);
  const saved = await history.save("device-a", "Flower care", [{ ...initial, battery: 0 }]);
  assert.equal(saved.sensors[0].readings.length, 1);
  assert.equal(saved.sensors[0].readings[0].battery, 0);
  assert.equal(
    (await history.save("device-a", "Flower care", [{ ...reading(), battery: 10 }])).sensors[0].readings.length,
    1,
  );
  assert.equal(
    (await history.save("device-a", "Flower care", [reading(new Date("2026-01-02T12:00:00Z"))])).sensors[0].readings
      .length,
    2,
  );
});

test("statistics handle empty, one-point, and zero-valued data", () => {
  assert.equal(statistics([], "moisture"), null);
  assert.deepEqual(statistics([reading()], "moisture"), { min: 0, max: 0, average: 0, latest: 0 });
  assert.deepEqual(statistics([reading(), { ...reading(), moisture: 10 }], "moisture"), {
    min: 0,
    max: 10,
    average: 5,
    latest: 10,
  });
});

test("preserves corrupt or unsupported history without overwriting it", async () => {
  const { data, history } = fixture();
  for (const raw of ["{", '{"version":2,"sensors":[]}', '{"version":1,"sensors":[{}]}']) {
    data.set(HISTORY_KEY, raw);
    await assert.rejects(history.save("device-a", "Flower care", [reading()], null), /not been overwritten/);
    assert.equal(data.get(HISTORY_KEY), raw);
  }
});

test("storage failures are propagated and unsuccessful snapshots can be retried", async () => {
  const { storage, history } = fixture();
  const initial = reading();
  const set = storage.setItem;
  storage.setItem = () => {
    throw new DOMException("Storage full", "QuotaExceededError");
  };
  await assert.rejects(history.save("device-a", "Flower care", [initial], null), /Storage full/);
  storage.setItem = set;
  assert.equal((await history.save("device-a", "Flower care", [initial], null)).sensors[0].readings.length, 1);
  storage.getItem = () => {
    throw new DOMException("Denied", "SecurityError");
  };
  assert.throws(() => history.load(), /Denied/);
});

test("concurrent tabs serialize creation, readings and renames without losing data", async () => {
  const { storage, locks, history } = fixture();
  const other = new History(storage, () => "other-id", locks);
  const [first] = await Promise.all([
    history.save("device-a", "Same name", [reading()], null, "Fern"),
    other.save("device-b", "Same name", [reading()], null, "Rose"),
  ]);
  const plant = first.sensors[0].id;
  await Promise.all([
    history.rename(plant, "Fern updated"),
    other.save("device-a", "Same name", [reading(new Date("2026-01-03T12:00:00Z"))]),
  ]);
  const result = history.load();
  assert.equal(result.sensors.length, 2);
  assert.equal(result.sensors[0].label, "Fern updated");
  assert.equal(result.sensors[0].readings.length, 2);
  assert.equal(result.sensors[1].label, "Rose");
});

test("unavailable locks reject writes and preserve existing storage", async () => {
  const { storage, history } = fixture();
  await history.save("device-a", "Sensor", [reading()], null);
  const before = storage.getItem(HISTORY_KEY);
  const unsafe = new History(storage, () => "id", null);
  await assert.rejects(unsafe.save("device-b", "Sensor", [reading()], null), /Web Locks/);
  await assert.rejects(unsafe.rename("id-1", "New label"), /Web Locks/);
  assert.equal(storage.getItem(HISTORY_KEY), before);
});
