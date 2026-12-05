import { memo, useId, useMemo, useRef, useState } from "react";
import { LIVE_SOURCE_WINDOW_IDS, WINDOW_OPTIONS_BY_ID } from "../../lib/dashboardConfig";
import "../../styles/trends.css";

const METRICS = {
  temperature: {
    key: "temperature",
    title: "Temperature",
    unit: "°C"
  },
  humidity: {
    key: "humidity",
    title: "Humidity",
    unit: "%"
  },
  pm2: {
    key: "pm2",
    title: "PM2.5",
    unit: "µg/m³",
    particulate: true
  },
  pm10: {
    key: "pm10",
    title: "PM10",
    unit: "µg/m³",
    particulate: true
  }
};
const CLIMATE_OPTIONS = [METRICS.temperature, METRICS.humidity];
const PARTICLE_OPTIONS = [METRICS.pm2, METRICS.pm10];
const PLOT_WIDTH = 1000;
const PLOT_HEIGHT = 200;
const tooltipTime = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});
const timeWithSeconds = new Intl.DateTimeFormat(undefined, {
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});

function niceStep(value) {
  const magnitude = 10 ** Math.floor(Math.log10(value));
  const fraction = value / magnitude;
  if (fraction <= 1.5) return magnitude;
  if (fraction <= 3) return 2 * magnitude;
  if (fraction <= 7) return 5 * magnitude;
  return 10 * magnitude;
}

function buildChart(data, metric, domain) {
  const averageKey = `${metric.key}Average`;
  let min = Infinity;
  let max = -Infinity;
  for (const row of data) {
    for (const value of [row[metric.key], row[averageKey]]) {
      if (Number.isFinite(value)) {
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
    }
  }
  if (min === Infinity) return null;

  const particulate = metric.particulate;
  const humidity = metric.key === "humidity";
  const padding = Math.max(1, (max - min) * 0.2);
  let low = Math.min(domain?.[0] ?? min, min);
  let high = Math.max(domain?.[1] ?? max, max);
  if (particulate) {
    low = 0;
    high = Math.max(4, max * 1.15);
  } else if (humidity) {
    low = Math.min(min, Math.max(0, min - padding));
    high = Math.max(max, Math.min(100, max + padding));
  }
  const step = Math.max(particulate ? 2 : 0.1, niceStep(Math.max(high - low, 1) / 4));
  const bottom = Math.floor(low / step) * step;
  const top = Math.max(bottom + step, Math.ceil(high / step) * step);
  const ticks = Array.from({ length: 1 + Math.round((top - bottom) / step) }, (_, i) =>
    Number((top - i * step).toFixed(2))
  );
  const first = data[0].timestamp;
  const last = data[data.length - 1].timestamp;
  const x = (time) => (last === first ? 0.5 : (time - first) / (last - first));
  const y = (value) => (top - value) / (top - bottom);

  function pathsFor(key, fill, connectGaps = false) {
    let stroke = "";
    let area = "";
    let segment = "";
    let startX = 0;
    let endX = 0;
    function finishSegment() {
      if (!segment) return;
      // A zero-length stroke with a round cap also draws an isolated sample.
      stroke += `${segment}h0`;
      if (fill) area += `${segment}L${endX},${PLOT_HEIGHT}H${startX}Z`;
      segment = "";
    }
    for (const row of data) {
      if (!Number.isFinite(row[key])) {
        if (!connectGaps) finishSegment();
        continue;
      }
      endX = Number((x(row.timestamp) * PLOT_WIDTH).toFixed(2));
      if (!segment) startX = endX;
      segment += `${segment ? "L" : "M"}${endX},${(y(row[key]) * PLOT_HEIGHT).toFixed(2)}`;
    }
    finishSegment();
    return { stroke, area };
  }
  return {
    ticks,
    first,
    last,
    x,
    y,
    reading: pathsFor(metric.key, true),
    average: pathsFor(averageKey, false, metric.key === "temperature").stroke
  };
}

function nearestIndex(data, timestamp) {
  let low = 0;
  let high = data.length - 1;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (data[middle].timestamp < timestamp) low = middle + 1;
    else high = middle;
  }
  if (low && timestamp - data[low - 1].timestamp <= data[low].timestamp - timestamp) {
    return low - 1;
  }
  return low;
}

function resolveSample(data, sample) {
  if (!sample) return null;
  const nearest = nearestIndex(data, sample.timestamp);
  const index = nearest + sample.offset;
  return data[index]?.timestamp === sample.timestamp ? index : nearest;
}

const TrendPlot = memo(function TrendPlot({
  model, data, metric, axisTickFormatter, readingLabel, averageLabel, bucketPeak
}) {
  const gradientId = useId();
  const descriptionId = useId();
  const scrubber = useRef(null);
  const [sample, setSample] = useState(null);
  const selected = resolveSample(data, sample);
  const point = selected === null ? null : data[selected];
  const timeTicks = useMemo(() => {
    const fractions = model.last === model.first ? [0.5] : [0, 0.25, 0.5, 0.75, 1];
    return fractions.map((fraction) => {
      const time = model.first + (model.last - model.first) * fraction;
      const label =
        model.last - model.first < 240_000 ? timeWithSeconds.format(time) : axisTickFormatter(time);
      return { fraction, label };
    });
  }, [model, axisTickFormatter]);

  function inspectSample(index) {
    const timestamp = data[index].timestamp;
    // Several devices can report at the same timestamp in an unfiltered live stream.
    const offset = index - nearestIndex(data, timestamp);
    setSample((previous) =>
      previous?.timestamp === timestamp && previous.offset === offset
        ? previous
        : { timestamp, offset }
    );
  }

  function inspectPointer(event) {
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width) return;
    const fraction = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    inspectSample(nearestIndex(data, model.first + fraction * (model.last - model.first)));
  }

  const fraction = point ? model.x(point.timestamp) : 0;
  const timestamp = point ? tooltipTime.format(point.timestamp) : "";
  const timeLabel = bucketPeak ? `Through ${timestamp}` : timestamp;
  const chartLabel = `${metric.title} trend chart`;
  const inspectMetric = metric.particulate ? metric.title : metric.title.toLowerCase();
  const readingValue = point?.[metric.key];
  const averageValue = point?.[`${metric.key}Average`];
  const unitSuffix = metric.unit === "%" ? "%" : ` ${metric.unit}`;
  const displayValue = (value) =>
    Number.isFinite(value) ? `${value.toFixed(1)}${unitSuffix}` : "Unavailable";

  return (
    <div className="trendGraph">
      <div
        className="trendPlot"
        onPointerMove={inspectPointer}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          scrubber.current?.focus({ preventScroll: true });
          inspectPointer(event);
        }}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch" && document.activeElement !== scrubber.current)
            setSample(null);
        }}
      >
        {model.ticks.map((tick) => (
          <div
            className="trendGridline"
            key={tick}
            style={{ top: `${model.y(tick) * 100}%` }}
            aria-hidden="true"
          >
            <span>{tick}</span>
          </div>
        ))}
        <svg
          className="trendDrawing"
          viewBox={`0 0 ${PLOT_WIDTH} ${PLOT_HEIGHT}`}
          preserveAspectRatio="none"
          role="img"
          aria-label={chartLabel}
          aria-describedby={descriptionId}
        >
          <title>{chartLabel}</title>
          <desc id={descriptionId}>
            {readingLabel} (solid) and {averageLabel} (dashed).
            {bucketPeak && ` Each peak is the highest ${metric.title} in its time bucket.`}
          </desc>
          <defs>
            <linearGradient
              id={gradientId}
              x1="0"
              x2="0"
              y1="0"
              y2="1"
              gradientUnits="objectBoundingBox"
            >
              <stop offset="0%" stopColor="currentColor" stopOpacity=".22" />
              <stop offset="100%" stopColor="currentColor" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <path d={model.reading.area} fill={`url(#${gradientId})`} />
          <path
            className="trendReading"
            d={model.reading.stroke}
            vectorEffect="non-scaling-stroke"
          />
          <path className="trendAverage" d={model.average} vectorEffect="non-scaling-stroke" />
        </svg>
        <input
          ref={scrubber}
          className="trendScrubber"
          type="range"
          min="0"
          max={data.length - 1}
          value={selected ?? data.length - 1}
          aria-label={`Inspect ${inspectMetric} ${bucketPeak ? "peaks" : "readings"}`}
          aria-valuetext={
            point
              ? `${timeLabel}, ${readingLabel} ${displayValue(readingValue)}, ${averageLabel} ${displayValue(averageValue)}`
              : undefined
          }
          onChange={(event) => inspectSample(Number(event.target.value))}
          onFocus={() => {
            if (!sample) inspectSample(data.length - 1);
          }}
          onBlur={() => setSample(null)}
          onKeyDown={(event) => {
            if (event.key === "Escape") event.currentTarget.blur();
          }}
        />
        {point && (
          <div className="trendInspection" aria-hidden="true">
            <div className="trendCursor" style={{ left: `${fraction * 100}%` }}>
              {Number.isFinite(readingValue) && (
                <i style={{ top: `${model.y(readingValue) * 100}%` }} />
              )}
            </div>
            <div
              className="trendTooltip"
              style={{
                left: `${fraction * 100}%`,
                transform: `translateX(-${fraction * 100}%)`
              }}
            >
              <strong>{timeLabel}</strong>
              <span>
                {readingLabel} <b>{displayValue(readingValue)}</b>
              </span>
              <span>
                {averageLabel} <b>{displayValue(averageValue)}</b>
              </span>
            </div>
          </div>
        )}
      </div>
      <div className="trendTimeTicks" aria-hidden="true">
        {timeTicks.map(({ fraction: at, label }) => (
          <span key={at} style={{ left: `${at * 100}%` }}>
            {label}
          </span>
        ))}
      </div>
    </div>
  );
});

const TrendPanel = memo(function TrendPanel({
  data,
  metric,
  domain,
  axisTickFormatter,
  isLive,
  averageLabel,
  onSelectMetric
}) {
  const model = useMemo(() => buildChart(data, metric, domain), [data, metric, domain]);
  const isParticulate = metric.particulate;
  const options = isParticulate ? PARTICLE_OPTIONS : CLIMATE_OPTIONS;
  const bucketPeak = isParticulate && !isLive;
  let readingLabel = isLive ? "Reading" : metric.title;
  if (isParticulate) readingLabel = bucketPeak ? `Peak ${metric.title}` : `${metric.title} reading`;
  return (
    <article
      className={`trendCard trendCard-${metric.key}`}
      id={isParticulate ? "particle-trend" : undefined}
      tabIndex={isParticulate ? -1 : undefined}
    >
      <header className="trendCardHeader">
        <h3 className={onSelectMetric ? "visuallyHidden" : undefined}>{metric.title}</h3>
        {onSelectMetric && (
          <div className="trendMetricSelect">
            <select
              aria-label={isParticulate ? "Particle chart metric" : "Climate chart metric"}
              value={metric.key}
              onChange={(event) => onSelectMetric(event.target.value)}
            >
              {options.map((option) => (
                <option key={option.key} value={option.key}>{option.title}</option>
              ))}
            </select>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="m4 6 4 4 4-4" />
            </svg>
          </div>
        )}
        <span>{metric.unit}</span>
      </header>
      {model ? (
        <TrendPlot
          key={metric.key}
          model={model}
          averageLabel={averageLabel}
          readingLabel={readingLabel}
          bucketPeak={bucketPeak}
          data={data}
          metric={metric}
          axisTickFormatter={axisTickFormatter}
        />
      ) : (
        <div className="trendEmpty">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
            <path
              d="M3 3v17h18M6 15l4-5 4 2 5-7"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <p>
            {isParticulate && data.length
              ? "Particle sensor unavailable."
              : "No readings in this window yet."}
          </p>
        </div>
      )}
      {model && (
        <div className="trendLegend">
          <span>
            <i />
            {readingLabel}
          </span>
          <span>
            <i />
            {averageLabel}
          </span>
        </div>
      )}
    </article>
  );
});

export default memo(function TrendPanels({
  axisTickFormatter,
  chartData,
  temperatureDomain,
  selectedWindow = WINDOW_OPTIONS_BY_ID.live,
  primaryMetric = "temperature",
  onSelectPrimaryMetric,
  particleMetric = "pm2",
  onSelectParticleMetric,
  children
}) {
  const climateMetric = primaryMetric === "humidity" ? METRICS.humidity : METRICS.temperature;
  const particles = particleMetric === "pm10" ? METRICS.pm10 : METRICS.pm2;
  const isLive = LIVE_SOURCE_WINDOW_IDS.has(selectedWindow.id);
  const averageMs = selectedWindow.trendAverageWindowMs
    ?? WINDOW_OPTIONS_BY_ID[selectedWindow.id].trendAverageWindowMs;
  const minutes = averageMs / 60_000;
  const interval = minutes % 60 === 0 ? `${minutes / 60}-hour` : `${minutes}-minute`;
  const averageLabel = `${interval} average`;
  return (
    <section className="readingTrends" aria-labelledby="monitoring-title">
      <div className="trendSectionHeader sectionHeading">
        <h2 id="monitoring-title">Reading trends</h2>
        {children}
      </div>
      <div className="trendCards">
        <TrendPanel
          metric={climateMetric}
          data={chartData}
          domain={climateMetric.key === "temperature" ? temperatureDomain : undefined}
          axisTickFormatter={axisTickFormatter}
          isLive={isLive}
          averageLabel={averageLabel}
          onSelectMetric={onSelectPrimaryMetric}
        />
        <TrendPanel
          metric={particles}
          data={chartData}
          axisTickFormatter={axisTickFormatter}
          isLive={isLive}
          averageLabel={averageLabel}
          onSelectMetric={onSelectParticleMetric}
        />
      </div>
    </section>
  );
});
