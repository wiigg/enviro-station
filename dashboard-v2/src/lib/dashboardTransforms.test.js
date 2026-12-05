import { describe, expect, it } from "vitest";
import { WINDOW_OPTIONS_BY_ID } from "./dashboardConfig";
import { buildKpis, normalizeReading } from "./readings";
import {
  appendReadingForWindow,
  buildTrendChartData,
  buildHistoryUrl,
  downsampleReadings,
  mergeReadingsForWindow,
  normalizeInsight,
  normalizeOpsEvent
} from "./dashboardTransforms";

describe("dashboard transforms", () => {
  it.each(["live", "1h", "24h", "7d"])("appends streamed values like a full %s merge", (id) => {
    const windowOption = {
      ...WINDOW_OPTIONS_BY_ID[id],
      queryMaxPoints: 4,
      retainedRangeMs: 12_000
    };
    let cache = [];
    const sample = (timestamp, pm2, deviceId = "station") => ({
      timestamp, deviceId, pm2, pmAvailable: pm2 !== null, temperature: 21
    });
    const stream = [
      sample(1_000, 45), sample(2_000, null), sample(4_000, 5),
      sample(6_000, 3), sample(8_000, 18), sample(10_000, 7),
      sample(5_000, 20), sample(10_000, null), sample(10_000, 8, "second"),
      sample(13_000, 11), sample(15_000, 10), sample(30_000, null)
    ];

    for (const reading of stream) {
      const expected = mergeReadingsForWindow([cache, [reading]], windowOption);
      const next = appendReadingForWindow(cache, reading, windowOption);
      expect(next).toEqual(expected);
      cache = next;
    }
  });

  it.each(["pm2", "pm2Max", "pm10", "pm10Max", "temperature", "humidity"])("preserves endpoints and a %s spike while downsampling", (field) => {
    const readings = Array.from({ length: 100 }, (_item, index) => ({
      timestamp: index * 1_000,
      pm2: 5,
      pm10: 9,
      temperature: 20,
      humidity: 40,
      ...(index === 50 ? { [field]: 70 } : {})
    }));

    const sampled = downsampleReadings(readings, 12);

    expect(sampled).toHaveLength(12);
    expect(sampled[0]).toBe(readings[0]);
    expect(sampled.at(-1)).toBe(readings.at(-1));
    expect(sampled).toContain(readings[50]);
  });

  it("averages humidity inside the chosen time window before chart downsampling", () => {
    const readings = [
      { timestamp: 0, humidity: 10 },
      { timestamp: 3_000, humidity: 40 },
      { timestamp: 4_000, humidity: 60 },
      { timestamp: 7_000, humidity: 80 }
    ];
    const chart = buildTrendChartData(readings, [readings[0], readings[3]], 4_000);

    expect(chart[1]).toMatchObject({ humidity: 80, humidityAverage: 60 });
  });

  it("excludes unavailable particle readings from rolling averages", () => {
    const readings = [
      { timestamp: 1_000, pm2: 10, pm10: 32, pm10Max: 80, temperature: 20 },
      { timestamp: 2_000, pm2: null, pm10: null, temperature: 22 },
      { timestamp: 3_000, pm2: 20, pm10: 0, temperature: 24 },
      { timestamp: 20_000, pm2: null, pm10: null, temperature: 24 }
    ];
    const chartData = buildTrendChartData(readings, readings, 10_000);

    expect(chartData[0]).toMatchObject({ pm10: 80, pm10Average: 32 });
    expect(chartData[1]).toMatchObject({ pm2Average: 10, pm10: null, pm10Average: 32 });
    expect(chartData[2]).toMatchObject({ pm2Average: 15, pm10: 0, pm10Average: 16, temperatureAverage: 22 });
    expect(chartData[3]).toMatchObject({ pm10: null, pm10Average: null });
  });

  it.each(["1h", "24h", "7d"])("preserves peaks and reports sensor dropout in %s", (id) => {
    const windowOption = WINDOW_OPTIONS_BY_ID[id];
    const bucketMs = Math.ceil(windowOption.retainedRangeMs / windowOption.queryMaxPoints);
    const timestamp = Math.floor(1_800_000_000_000 / bucketMs) * bucketMs;
    const good = {
      timestamp, temperature: 20, humidity: 40,
      pmAvailable: true, pm1: 3, pm2: 5, pm10: 9
    };
    const missing = {
      ...good, timestamp: timestamp + 1000,
      pmAvailable: false, pm1: null, pm2: null, pm10: null
    };
    const merged = mergeReadingsForWindow([[good], [missing]], windowOption);

    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ pmAvailable: false, pm2Max: 5, pm10Max: 9 });
    expect(buildKpis(merged, id).slice(0, 2)).toEqual([
      expect.objectContaining({ value: "--", state: "muted", trend: "Sensor unavailable" }),
      expect.objectContaining({ value: "--", state: "muted", trend: "Sensor unavailable" })
    ]);
    expect(buildTrendChartData(merged, merged, bucketMs)[0]).toMatchObject({
      pm2: 5, pm2Average: 5, pm10: 9, pm10Average: 9
    });

    const restored = { ...good, timestamp: timestamp + 2000, pm2: 2 };
    const recovered = mergeReadingsForWindow([merged, [restored]], windowOption);
    expect(buildKpis(recovered, id)[0]).toMatchObject({ value: "2.0", state: "ok" });
    expect(recovered[0]).toMatchObject({ pmAvailable: true, pm2Max: 5 });
  });

  it.each([
    [{ pm2_max: 23, pm10_max: 52 }, 23],
    [{ pm10_max: 52 }, 6]
  ])("keeps reported bucket peaks %j when the live buffer repeats an unavailable sample", (peaks, expectedPm2) => {
    const values = {
      timestamp: 1_800_000_000, temperature: 21, pressure: 1012, humidity: 48,
      oxidised: 1, reduced: 1, nh3: 1, pm1: 3, pm2: 6, pm10: 9
    };
    const history = normalizeReading({
      ...values, pm_available: true, latest_pm_available: false, ...peaks
    });
    const live = normalizeReading({ ...values, pm_available: false, pm2: 99 });

    const windowOption = WINDOW_OPTIONS_BY_ID["7d"];
    const historyOnly = mergeReadingsForWindow([[history]], windowOption);
    const withOverlay = mergeReadingsForWindow([[history], [live]], windowOption);
    for (const merged of [historyOnly, withOverlay]) {
      expect(merged[0]).toMatchObject({ pmAvailable: false, pm2Max: expectedPm2, pm10Max: 52 });
      expect(buildKpis(merged, "7d")[0]).toMatchObject({ value: "--", trend: "Sensor unavailable" });
      expect(buildTrendChartData(merged, merged, 60_000)[0]).toMatchObject({
        pm2: expectedPm2, pm2Average: 6, pm10: 52, pm10Average: 9
      });
    }
  });

  it("builds bounded history requests for persisted windows", () => {
    const now = 1_800_000_000_000;
    const url = new URL(
      buildHistoryUrl("https://api.example.com", WINDOW_OPTIONS_BY_ID["24h"], now)
    );

    expect(url.pathname).toBe("/api/readings");
    expect(url.searchParams.get("to")).toBe(String(now));
    expect(url.searchParams.get("max_points")).toBe("960");
  });

  it("keeps raw live readings from dominating a seven-day window", () => {
    const windowOption = WINDOW_OPTIONS_BY_ID["7d"];
    const endTimestamp = 1_800_000_000_000;
    const bucketMs = Math.ceil(
      windowOption.retainedRangeMs / windowOption.queryMaxPoints
    );
    const startTimestamp = endTimestamp - windowOption.retainedRangeMs;
    const reading = (timestamp, pm2 = 5) => ({
      deviceId: "station-1",
      timestamp,
      temperature: 20,
      pressure: 100_000,
      humidity: 45,
      oxidised: 1,
      reduced: 1,
      nh3: 1,
      pm1: pm2,
      pm2,
      pm10: pm2
    });
    const historicalReadings = Array.from(
      { length: windowOption.queryMaxPoints },
      (_item, index) => reading(startTimestamp + index * bucketMs)
    );
    const liveReadings = Array.from({ length: 1_200 }, (_item, index) =>
      reading(
        endTimestamp - (1_199 - index) * 1_000,
        index === 500 ? 100 : 5
      )
    );

    const merged = mergeReadingsForWindow(
      [historicalReadings, liveReadings],
      windowOption
    );
    const recentReadings = merged.filter(
      (item) => item.timestamp >= endTimestamp - 30 * 60 * 1_000
    );

    expect(merged.length).toBeLessThanOrEqual(windowOption.queryMaxPoints);
    expect(recentReadings.length).toBeLessThanOrEqual(5);
    expect(recentReadings.some((item) => item.pm2Max === 100)).toBe(true);
    expect(merged.at(-1).timestamp).toBe(endTimestamp);
  });

  it("creates stable unique keys when live events reuse a zero database id", () => {
    const first = normalizeOpsEvent({
      id: 0,
      timestamp: 1_800_000_000_000,
      title: "Device connected",
      detail: "Telemetry resumed"
    });
    const second = normalizeOpsEvent({
      id: 0,
      timestamp: 1_800_000_001_000,
      title: "Device disconnected",
      detail: "Telemetry paused"
    });

    expect(first.id).not.toBe(second.id);
  });

  it("keeps only safe HTTPS insight sources", () => {
    const insight = normalizeInsight({
      topic: "temperature",
      kind: "tip",
      severity: "info",
      title: "Cooler outside",
      message: "Brief ventilation may help.",
      sources: [
        { title: "Met Office", url: "https://www.metoffice.gov.uk/weather" },
        { title: "Unsafe", url: "http://example.com/source" }
      ]
    });

    expect(insight.sources).toEqual([
      { title: "Met Office", url: "https://www.metoffice.gov.uk/weather" }
    ]);
  });
});
