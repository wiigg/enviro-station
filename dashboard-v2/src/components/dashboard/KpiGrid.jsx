import { memo } from "react";

const metrics = {
  "PM2.5": {
    key: "pm2",
    title: "PM2.5",
    glyph: (
      <>
        <circle cx="6" cy="9" r="1.4" />
        <circle cx="14" cy="5" r="1.4" />
        <circle cx="11" cy="14" r="1.4" />
        <circle cx="18" cy="11" r="1.4" />
        <circle cx="17" cy="18" r="1.4" />
        <circle cx="5.5" cy="18.5" r="1" />
      </>
    )
  },
  PM10: {
    key: "pm10",
    title: "PM10",
    glyph: (
      <>
        <circle cx="6.5" cy="8.5" r="2.3" />
        <circle cx="15.5" cy="6" r="1.6" />
        <circle cx="16.5" cy="15.5" r="3" />
        <circle cx="6.5" cy="17.5" r="1.5" />
      </>
    )
  },
  Temp: {
    key: "temperature",
    title: "Temperature",
    glyph: (
      <>
        <path d="M9.5 14.2V5a2.5 2.5 0 0 1 5 0v9.2a4.5 4.5 0 1 1-5 0Z" />
        <path d="M12 8v8" />
        <circle cx="12" cy="18" r="1.35" />
      </>
    )
  },
  Humidity: {
    key: "humidity",
    title: "Humidity",
    glyph: (
      <>
        <path d="M12 2.5C9.5 6 5.5 10.6 5.5 14a6.5 6.5 0 1 0 13 0c0-3.4-4-8-6.5-11.5Z" />
        <path d="M9 14.5a3.2 3.2 0 0 0 2.8 3.2" />
      </>
    )
  }
};

const stateLabels = { alert: "Action", warn: "Watch", ok: "Good", muted: "Waiting" };
const rangeLabels = {
  live: "Last 15 minutes",
  "1h": "Last hour",
  "24h": "Last 24 hours",
  "7d": "Last 7 days"
};

const Sparkline = memo(function Sparkline({ readings, field }) {
  if (readings.length < 2) return null;
  const first = readings[0].timestamp;
  const duration = readings[readings.length - 1].timestamp - first;
  if (duration <= 0) return null;
  const values = readings.map((row) => row[field]);
  const finite = values.filter(Number.isFinite);
  if (finite.length < 2) return null;
  const min = Math.min(...finite);
  const max = Math.max(...finite);
  let path = "";
  let connected = false;
  values.forEach((value, index) => {
    if (!Number.isFinite(value)) {
      connected = false;
      return;
    }
    const x = 2 + ((readings[index].timestamp - first) / duration) * 82;
    const y = max > min ? 24 - ((value - min) / (max - min)) * 18 : 15;
    path += `${connected ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`;
    connected = true;
  });
  return (
    <svg className="sparkline" viewBox="0 0 86 30" aria-hidden="true">
      <path d={path} />
    </svg>
  );
});

export default memo(function KpiGrid({ kpis, readings = [], windowId, onInspectMetric }) {
  return (
    <section aria-labelledby="sensors-title">
      <div className="sectionHeading sensorHeading">
        <h2 id="sensors-title">Sensor readings</h2>
        <span className="windowCaption">{rangeLabels[windowId]}</span>
      </div>
      <div className="kpiGrid">
        {kpis.map((item) => {
          const metric = metrics[item.label];
          const stateLabel = item.unavailable
            ? "Unavailable"
            : (stateLabels[item.state] ?? item.state);
          return (
            <article className={`kpi kpi-${metric?.key ?? "other"}`} key={item.label}>
              <div className="kpiHead">
                <span className="kpiIcon">
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    {metric?.glyph}
                  </svg>
                </span>
                <h3>
                  {metric ? (
                    <button
                      className="metricTrendLink"
                      type="button"
                      aria-label={`View ${metric.title.toLowerCase()} trend`}
                      aria-controls="trends"
                      onClick={() => onInspectMetric(metric.key)}
                    >
                      {metric.title}
                    </button>
                  ) : (
                    item.label
                  )}
                </h3>
                <span className={`kpiState state-${item.state}`}>{stateLabel}</span>
              </div>
              <div className="kpiBody">
                <p className="kpiValue">
                  {item.value === "--" ? "—" : item.value}
                  <span>{item.unit}</span>
                </p>
                {metric && item.state !== "muted" && (
                  <Sparkline readings={readings} field={metric.key} />
                )}
              </div>
              <p className="kpiTrend">{item.trend}</p>
            </article>
          );
        })}
      </div>
    </section>
  );
});
