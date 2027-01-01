import assert from "node:assert/strict";
import { test } from "node:test";
import { chartGeometry, HISTORY_KEY, History, historySeries, METRICS, statistics } from "../src/history.js";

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

test("clearing one plant's history keeps other plants, its label and its sensor association", async () => {
  const { storage, history } = fixture();
  const fern = (await history.save("device-a", "Flower care", [reading()], null, "Fern")).sensors[0].id;
  await history.save("device-a", "Flower care", [reading(new Date("2026-01-02T12:00:00Z"))]);
  await history.save("device-b", "Flower care", [reading()], null, "Rose");
  const rose = structuredClone(history.load().sensors[1]);

  const cleared = await history.clearReadings(fern);
  assert.deepEqual(cleared.sensors[0].readings, []);
  assert.equal(cleared.sensors[0].label, "Fern");
  assert.deepEqual(cleared.sensors[0].aliases, ["device-a"]);
  assert.deepEqual(cleared.sensors[1], rose);
  assert.deepEqual(new History(storage).load(), cleared);

  const next = await history.save("device-a", "Flower care", [reading(new Date("2026-02-01T12:00:00Z"))]);
  assert.equal(next.sensors.length, 2);
  assert.deepEqual(
    next.sensors[0].readings.map(({ updated }) => updated),
    ["2026-02-01T12:00:00.000Z"],
  );
});

test("readings measured before a clear stay cleared, whatever the clock says", async () => {
  const { storage, locks, history } = fixture();
  const other = new History(storage, () => "other-id", locks);
  const measure = (source, updated) => {
    const snapshot = reading(new Date(updated));
    source.stamp(snapshot);
    return snapshot;
  };
  const fern = (await history.save("device-a", "Flower care", [reading()], null)).sensors[0].id;
  const measured = measure(history, "2026-01-05T12:00:00Z");
  await history.save("device-a", "Flower care", [measured]);
  // Another tab measured this reading before the clear but has not saved it yet.
  const pending = measure(other, "2026-01-04T12:00:00Z");

  await history.clearReadings(fern);
  const late = { ...measured, battery: 80 };
  history.stamp(late);
  assert.deepEqual((await history.save("device-a", "Flower care", [late])).sensors[0].readings, []);
  assert.deepEqual((await other.save("device-a", "Flower care", [pending])).sensors[0].readings, []);

  // The clock has moved back: a new reading is stamped before every cleared one but still saves.
  const fresh = measure(history, "2026-01-01T12:00:00Z");
  assert.equal((await history.save("device-a", "Flower care", [fresh])).sensors[0].readings.length, 1);

  await history.clearReadings(fern);
  await history.save("device-a", "Flower care", [late, fresh]);
  assert.deepEqual((await other.save("device-a", "Flower care", [pending])).sensors[0].readings, []);
  // A new measurement whose clock repeats an earlier measurement's exact time is not its battery update.
  const repeated = measure(history, "2026-01-05T12:00:00Z");
  await history.clearReadings(fern);
  const sameTime = measure(history, "2026-01-05T12:00:00Z");
  assert.deepEqual(
    (await history.save("device-a", "Flower care", [repeated, sameTime])).sensors[0].readings.map(
      ({ updated }) => updated,
    ),
    ["2026-01-05T12:00:00.000Z"],
  );
});

test("a battery update for a newly linked sensor's first reading stays cleared", async () => {
  const { storage, locks, history } = fixture();
  const other = new History(storage, () => "other-id", locks);
  const first = reading();
  history.stamp(first);
  const plant = (await history.save("device-new", "Flower care", [first], null)).sensors[0].id;
  await history.clearReadings(plant);
  const battery = { ...first, battery: 55 };
  history.stamp(battery);
  assert.deepEqual((await history.save("device-new", "Flower care", [battery])).sensors[0].readings, []);

  // The battery update arrives while the first save waits for the lock, and another tab clears in between.
  const next = reading(new Date("2026-01-02T12:00:00Z"));
  history.stamp(next);
  const association = history.save("device-other", "Flower care", [next], null);
  const clear = other.clearReadings("id-2");
  const queued = { ...next, battery: 40 };
  history.stamp(queued);
  const result = await Promise.all([association, clear, history.save("device-other", "Flower care", [queued])]);
  assert.deepEqual(result[2].sensors[1].readings, []);
});

test("another tab's reading from a then-unlinked sensor stays cleared, and other plants are unaffected", async () => {
  const { storage, locks, history } = fixture();
  const other = new History(storage, () => "other-id", locks);
  const rose = (await other.save("device-b", "Flower care", [reading()], null, "Rose")).sensors[0].id;
  const roseReading = reading(new Date("2026-01-03T12:00:00Z"));
  other.stamp(roseReading);
  // This tab measured the probe before the other tab linked it to a plant and cleared that plant.
  const unlinked = reading(new Date("2026-01-03T12:00:00Z"));
  other.stamp(unlinked);
  const fern = (await history.save("device-a", "Flower care", [reading()], null, "Fern")).sensors[1].id;
  await history.clearReadings(fern);

  const saved = await other.save("device-a", "Flower care", [unlinked]);
  assert.deepEqual(saved.sensors[1].readings, []);
  const roses = await other.save("device-b", "Flower care", [roseReading]);
  assert.equal(roses.sensors.find(({ id }) => id === rose).readings.length, 2);
});

test("clearing an unknown plant or without locks leaves storage unchanged", async () => {
  const { storage, history } = fixture();
  await history.save("device-a", "Sensor", [reading()], null);
  const before = storage.getItem(HISTORY_KEY);
  await assert.rejects(history.clearReadings("missing"), /no longer in saved history/);
  await assert.rejects(new History(storage, () => "id", null).clearReadings("id-1"), /Web Locks/);
  assert.equal(storage.getItem(HISTORY_KEY), before);
});

test("shared periods filter selected plants inclusively, sort snapshots and leave saved data unchanged", () => {
  const now = Date.parse("2026-02-01T12:00:00Z");
  const day = 24 * 60 * 60 * 1000;
  const snapshot = (days) => ({ ...reading(), updated: new Date(now - days * day).toISOString() });
  const sensors = [
    { id: "fern", readings: [snapshot(0), snapshot(31), snapshot(7), snapshot(30), snapshot(8), snapshot(-1)] },
    { id: "rose", readings: [snapshot(2)] },
  ];
  const original = structuredClone(sensors);
  const selected = new Set(["fern"]);
  assert.deepEqual(historySeries(sensors, selected, "7", now)[0].readings, [snapshot(7), snapshot(0)]);
  assert.deepEqual(historySeries(sensors, selected, "30", now)[0].readings, [
    snapshot(30),
    snapshot(8),
    snapshot(7),
    snapshot(0),
  ]);
  assert.equal(historySeries(sensors, selected, "all", now)[0].readings.length, 6);
  assert.equal(historySeries(sensors, new Set(["fern", "rose"]), "all", now).length, 2);
  assert.deepEqual(historySeries(sensors, new Set(), "all", now), []);
  assert.deepEqual(sensors, original);
});

test("overlaid plants share time and per-metric scales without combining different measurements", () => {
  const first = { ...reading(), updated: "2026-01-01T12:00:00Z", temperature: -10, conductivity: 1000 };
  const middle = { ...first, updated: "2026-01-02T12:00:00Z", temperature: 0, conductivity: 2000 };
  const last = { ...first, updated: "2026-01-05T12:00:00Z", temperature: 10, conductivity: 3000 };
  const series = [
    { sensor: { id: "fern" }, readings: [first, last] },
    { sensor: { id: "rose" }, readings: [middle] },
  ];
  const temperature = chartGeometry(series, "temperature");
  const conductivity = chartGeometry(series, "conductivity");
  assert.equal(temperature.first, Date.parse(first.updated));
  assert.equal(temperature.last, Date.parse(last.updated));
  assert.deepEqual(
    temperature.series[0].points.map(({ x }) => x),
    [74, 680],
  );
  assert.equal(temperature.series[1].points[0].x, 225.5);
  assert.equal(temperature.series[1].points[0].y, 110);
  assert.ok(temperature.min <= -10 && temperature.max >= 10);
  assert.ok(conductivity.min <= 1000 && conductivity.max >= 3000);
  assert.deepEqual(
    conductivity.series.map(({ points }) => points.map(({ x }) => x)),
    [[74, 680], [225.5]],
  );
  assert.equal(temperature.series[1].points[0].reading, middle);
});

test("empty, single, identical-time and constant-value graphs have finite positions for all four metrics", () => {
  assert.equal(chartGeometry([], "moisture"), null);
  assert.equal(chartGeometry([{ sensor: { id: "empty" }, readings: [] }], "light"), null);
  const snapshot = { ...reading(), updated: "2026-01-01T12:00:00Z" };
  const series = [
    { sensor: { id: "fern" }, readings: [snapshot] },
    { sensor: { id: "rose" }, readings: [{ ...snapshot }] },
  ];
  for (const { key } of METRICS) {
    const chart = chartGeometry(series, key);
    assert.ok(chart.min < chart.max && chart.min >= 0);
    const [fern, rose] = chart.series.map(({ points }) => points.map(({ x, y }) => [x, y]));
    assert.deepEqual(fern, rose);
    const [[x, y]] = fern;
    assert.equal(x, (chart.plot.left + chart.plot.right) / 2);
    assert.ok(y >= chart.plot.top && y <= chart.plot.bottom);
    assert.deepEqual(chart.xTicks, [{ time: chart.first, x }]);
  }
});

test("axes use round, evenly spaced value steps and time ticks that contain every reading", () => {
  const at = (updated, values) => ({ ...reading(), updated: new Date(updated).toISOString(), ...values });
  const chartFor = (readings, key, width) => chartGeometry([{ sensor: { id: "fern" }, readings }], key, width);
  const values = (chart) => chart.yTicks.map(({ value }) => value);

  const moisture = [at("2026-01-01T07:13:00", { moisture: 52 }), at("2026-02-14T19:41:00", { moisture: 64 })];
  assert.deepEqual(values(chartFor(moisture, "moisture")), [50, 55, 60, 65]);

  const negative = [at("2026-01-01T07:00:00", { temperature: -3.4 }), at("2026-01-02T07:00:00", { temperature: 21.7 })];
  assert.deepEqual(values(chartFor(negative, "temperature")), [-10, 0, 10, 20, 30]);

  for (const width of [280, 720]) {
    for (const span of [0.5, 90, 7200, 7 * 86400, 30 * 86400, 900 * 86400]) {
      const start = Date.parse("2026-01-01T07:13:00");
      const chart = chartFor([at(start, { light: 3 }), at(start + span * 1000, { light: 48213 })], "light", width);
      assert.ok(chart.min <= 3 && chart.max >= 48213);
      assert.ok(chart.xTicks.length >= 1 && chart.xTicks.length <= Math.max(3, Math.floor((width - 114) / 90)));
      const gaps = chart.xTicks.slice(1).map((tick, i) => tick.time - chart.xTicks[i].time);
      const tolerance = chart.xStep >= 86400000 ? 3600000 : 0; // daylight-saving changes
      for (const gap of gaps) assert.ok(Math.abs(gap - chart.xStep) <= tolerance);
      for (const { time } of chart.xTicks) assert.ok(time >= chart.first && time <= chart.last);
    }
  }
});

test("all-history graphs retain more than 100 snapshots and their exact values", () => {
  const readings = Array.from({ length: 125 }, (_, index) => ({
    ...reading(),
    updated: new Date(Date.UTC(2026, 0, 1, 12, index)).toISOString(),
    light: index,
  }));
  const series = historySeries([{ id: "fern", readings }], new Set(["fern"]), "all", Date.UTC(2026, 1, 1));
  const chart = chartGeometry(series, "light");
  assert.equal(chart.series[0].points.length, 125);
  assert.equal(chart.series[0].points[0].reading.light, 0);
  assert.equal(chart.series[0].points[124].reading.light, 124);
});
