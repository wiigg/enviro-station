const NUMERIC_FIELDS = [
  "timestamp",
  "temperature",
  "pressure",
  "humidity",
  "oxidised",
  "reduced",
  "nh3",
  "pm1",
  "pm2",
  "pm10"
];

const OPTIONAL_NUMERIC_FIELDS = {
  pm1_max: "pm1Max",
  pm2_max: "pm2Max",
  pm10_max: "pm10Max"
};

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;
const HOUR_AGO_BASELINE_WINDOW_MS = 10 * MINUTE_MS;
const NEARBY_YESTERDAY_WINDOW_MS = 90 * 60 * 1000;
const NEARBY_LAST_WEEK_WINDOW_MS = 12 * HOUR_MS;
const MIN_BUCKET_SAMPLES = 3;

export function normalizeReading(raw) {
  if (!raw || typeof raw !== "object") {
    return null;
  }

  const output = {};
  for (const field of NUMERIC_FIELDS) {
    const parsed = Number(raw[field]);
    if (!Number.isFinite(parsed)) {
      return null;
    }
    output[field] = field === "timestamp" ? normalizeTimestamp(parsed) : parsed;
  }
  for (const [rawField, outputField] of Object.entries(OPTIONAL_NUMERIC_FIELDS)) {
    if (raw[rawField] === undefined || raw[rawField] === null) {
      continue;
    }
    const parsed = Number(raw[rawField]);
    if (Number.isFinite(parsed)) {
      output[outputField] = parsed;
    }
  }
  if (typeof raw.device_id === "string" && raw.device_id.trim()) {
    output.deviceId = raw.device_id.trim();
  }

  const hasParticulate = raw.pm_available !== false;
  output.pmAvailable = hasParticulate && raw.latest_pm_available !== false;
  if (!hasParticulate) {
    output.pm1 = null;
    output.pm2 = null;
    output.pm10 = null;
    output.pm1Max = null;
    output.pm2Max = null;
    output.pm10Max = null;
  }

  return output;
}

export function normalizeReadings(rawReadings) {
  if (!Array.isArray(rawReadings)) {
    return [];
  }

  return rawReadings
    .map(normalizeReading)
    .filter(Boolean)
    .sort((a, b) => a.timestamp - b.timestamp);
}

export function buildKpis(readings, windowId = "live") {
  const latest = readings[readings.length - 1];

  if (!latest) {
    return [
      { label: "PM2.5", value: "--", unit: "µg/m³", trend: "Waiting for data", state: "muted" },
      { label: "PM10", value: "--", unit: "µg/m³", trend: "Waiting for data", state: "muted" },
      { label: "Temp", value: "--", unit: "°C", trend: "Waiting for data", state: "muted" },
      { label: "Humidity", value: "--", unit: "%", trend: "Waiting for data", state: "muted" }
    ];
  }

  const visibleReadings = readingsForWindow(readings, latest.timestamp, windowId);
  const samples = visibleReadings.slice(Math.max(0, visibleReadings.length - 30), -1);

  return [
    {
      label: "PM2.5",
      unit: "µg/m³",
      trend: latest.pmAvailable
        ? metricTrend(readings, samples, latest, "pm2", "µg/m³", 1, windowId)
        : "Sensor unavailable",
      unavailable: !latest.pmAvailable,
      ...measuredCondition(latest.pmAvailable ? latest.pm2 : null, 1, (value) =>
        particulateCondition(value, "PM2.5", 8, 15)
      )
    },
    {
      label: "PM10",
      unit: "µg/m³",
      trend: latest.pmAvailable
        ? metricTrend(readings, samples, latest, "pm10", "µg/m³", 1, windowId)
        : "Sensor unavailable",
      unavailable: !latest.pmAvailable,
      ...measuredCondition(latest.pmAvailable ? latest.pm10 : null, 1, (value) =>
        particulateCondition(value, "PM10", 30, 45)
      )
    },
    {
      label: "Temp",
      unit: "°C",
      trend: metricTrend(readings, samples, latest, "temperature", "°C", 1, windowId),
      ...measuredCondition(latest.temperature, 1, temperatureCondition)
    },
    {
      label: "Humidity",
      unit: "%",
      trend: metricTrend(readings, samples, latest, "humidity", "points", 0, windowId),
      ...measuredCondition(latest.humidity, 0, humidityCondition)
    }
  ];
}

function average(values) {
  if (!values.length) {
    return Number.NaN;
  }
  return values.reduce((total, value) => total + value, 0) / values.length;
}

function metricTrend(readings, samples, latest, field, unit, decimals, windowId) {
  if (windowId === "live") {
    const recentBaseline = average(finiteFieldValues(samples, field));
    if (Number.isFinite(recentBaseline)) {
      return describeDelta(latest[field] - recentBaseline, unit, decimals, "recent average");
    }
  }

  if (windowId === "1h") {
    const exactHourAgoBaseline = averageFieldInWindow(
      readings,
      latest.timestamp - HOUR_MS,
      latest.timestamp - HOUR_MS + HOUR_AGO_BASELINE_WINDOW_MS,
      field
    );
    const hourAgoBaseline = Number.isFinite(exactHourAgoBaseline)
      ? exactHourAgoBaseline
      : Number.NaN;

    if (Number.isFinite(hourAgoBaseline)) {
      return describeDelta(latest[field] - hourAgoBaseline, unit, decimals, "an hour ago");
    }
  }

  if (windowId === "24h") {
    const yesterdayHourBaseline = averageFieldInWindow(
      readings,
      startOfHour(latest.timestamp - DAY_MS),
      startOfHour(latest.timestamp - DAY_MS) + HOUR_MS,
      field
    );

    if (Number.isFinite(yesterdayHourBaseline)) {
      return describeDelta(
        latest[field] - yesterdayHourBaseline,
        unit,
        decimals,
        "same time yesterday"
      );
    }

    const nearbyYesterdayBaseline = averageFieldInWindow(
      readings,
      latest.timestamp - DAY_MS - NEARBY_YESTERDAY_WINDOW_MS,
      latest.timestamp - DAY_MS + NEARBY_YESTERDAY_WINDOW_MS,
      field
    );

    if (Number.isFinite(nearbyYesterdayBaseline)) {
      return describeDelta(
        latest[field] - nearbyYesterdayBaseline,
        unit,
        decimals,
        "same time yesterday"
      );
    }
  }

  if (windowId === "7d") {
    const lastWeekHourBaseline = averageFieldInWindow(
      readings,
      startOfHour(latest.timestamp - WEEK_MS),
      startOfHour(latest.timestamp - WEEK_MS) + HOUR_MS,
      field
    );

    if (Number.isFinite(lastWeekHourBaseline)) {
      return describeDelta(
        latest[field] - lastWeekHourBaseline,
        unit,
        decimals,
        "same time last week"
      );
    }

    const nearbyLastWeekBaseline = averageFieldInWindow(
      readings,
      latest.timestamp - WEEK_MS - NEARBY_LAST_WEEK_WINDOW_MS,
      latest.timestamp - WEEK_MS + NEARBY_LAST_WEEK_WINDOW_MS,
      field
    );

    if (Number.isFinite(nearbyLastWeekBaseline)) {
      return describeDelta(
        latest[field] - nearbyLastWeekBaseline,
        unit,
        decimals,
        "same time last week"
      );
    }
  }

  const oldestVisibleReading = oldestReadingForWindow(
    readings,
    latest.timestamp,
    windowId,
    field
  );
  if (oldestVisibleReading && oldestVisibleReading.timestamp < latest.timestamp) {
    const fallbackReferenceLabel =
      windowId === "1h"
        ? "last hour"
        : referenceLabelForElapsed(latest.timestamp - oldestVisibleReading.timestamp);

    return describeDelta(
      latest[field] - oldestVisibleReading[field],
      unit,
      decimals,
      fallbackReferenceLabel
    );
  }

  const baseline = average(finiteFieldValues(samples, field));
  if (!Number.isFinite(baseline)) {
    return "Waiting for baseline";
  }

  return describeDelta(latest[field] - baseline, unit, decimals, "recent average");
}

function describeDelta(delta, unit, decimals, referenceLabel) {
  const threshold = decimals === 0 ? 1 : 0.1;
  if (Math.abs(delta) < threshold) {
    return `Steady vs ${referenceLabel}`;
  }

  const magnitude = Math.abs(delta).toFixed(decimals);
  const sign = delta > 0 ? "+" : "−";
  const displayUnit = unit === "points" && magnitude === "1" ? "point" : unit;
  return `${sign}${magnitude} ${displayUnit} vs ${referenceLabel}`;
}

function measuredCondition(value, decimals, classify) {
  if (value == null) return { value: "--", state: "muted" };
  const condition = classify(value);
  // Rounding 39.8% up to 40% would put a low-humidity reading in the normal range.
  for (let precision = decimals; precision <= 2; precision += 1) {
    const formatted = value.toFixed(precision);
    const rounded = Number(formatted);
    if (rounded === value || classify(rounded).state === condition.state) {
      return { ...condition, value: formatted };
    }
  }
  const boundary = Number(value.toFixed(2));
  return { ...condition, value: `${value < boundary ? "<" : ">"}${boundary}` };
}

function particulateCondition(value, label, warnAt, alertAbove) {
  if (value > alertAbove) return { state: "alert", condition: `High ${label}` };
  if (value >= warnAt) return { state: "warn", condition: `Elevated ${label}` };
  return { state: "ok" };
}

function temperatureCondition(value) {
  if (value <= 18) return { state: value <= 15 ? "alert" : "warn", condition: "Low temperature" };
  if (value >= 26) return { state: value >= 30 ? "alert" : "warn", condition: "High temperature" };
  return { state: "ok" };
}

function humidityCondition(value) {
  if (value < 40) return { state: value < 25 ? "alert" : "warn", condition: "Low humidity" };
  if (value >= 60) return { state: value >= 70 ? "alert" : "warn", condition: "High humidity" };
  return { state: "ok" };
}

function normalizeTimestamp(timestamp) {
  // Device/backend currently emit Unix seconds; charting code expects milliseconds.
  if (timestamp < 1_000_000_000_000) {
    return Math.trunc(timestamp * 1000);
  }
  return Math.trunc(timestamp);
}

function startOfHour(timestamp) {
  return timestamp - (timestamp % HOUR_MS);
}

function readingsForWindow(readings, latestTimestamp, windowId) {
  const rangeMs = rangeForWindow(windowId);
  if (!Number.isFinite(rangeMs)) {
    return readings;
  }

  const cutoffTimestamp = latestTimestamp - rangeMs;
  return readings.filter((reading) => reading.timestamp >= cutoffTimestamp);
}

function oldestReadingForWindow(readings, latestTimestamp, windowId, field) {
  const visibleReadings = readingsForWindow(readings, latestTimestamp, windowId);
  return visibleReadings.find((reading) => Number.isFinite(reading[field])) ?? null;
}

function rangeForWindow(windowId) {
  if (windowId === "live") {
    return 15 * MINUTE_MS;
  }
  if (windowId === "1h") {
    return HOUR_MS;
  }
  if (windowId === "24h") {
    return DAY_MS;
  }
  if (windowId === "7d") {
    return WEEK_MS;
  }
  return Number.NaN;
}

function referenceLabelForElapsed(elapsedMs) {
  if (elapsedMs >= DAY_MS) {
    return formatElapsedLabel(Math.round(elapsedMs / DAY_MS), "day");
  }
  if (elapsedMs >= HOUR_MS) {
    return formatElapsedLabel(Math.round(elapsedMs / HOUR_MS), "hour");
  }
  if (elapsedMs >= MINUTE_MS) {
    return formatElapsedLabel(Math.round(elapsedMs / MINUTE_MS), "minute");
  }
  return "moments ago";
}

function formatElapsedLabel(value, unit) {
  if (value === 1) {
    return `1 ${unit} ago`;
  }
  return `${value} ${unit}s ago`;
}

function averageFieldInWindow(readings, startInclusive, endExclusive, field) {
  const values = readings
    .filter((reading) => reading.timestamp >= startInclusive && reading.timestamp < endExclusive)
    .map((reading) => reading[field])
    .filter(Number.isFinite);

  if (values.length < MIN_BUCKET_SAMPLES) {
    return Number.NaN;
  }

  return average(values);
}

function finiteFieldValues(readings, field) {
  return readings.map((reading) => reading[field]).filter(Number.isFinite);
}
