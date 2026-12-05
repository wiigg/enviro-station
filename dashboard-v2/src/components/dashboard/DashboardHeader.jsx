import { memo } from "react";
import forestSmall from "../../assets/station-forest-small.webp";
import forest from "../../assets/station-forest.webp";

const lastReadingFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit"
});

function stationSummary(kpis, connectionStatus) {
  if (connectionStatus === "offline") return { label: "Stale readings", tone: "alert" };
  if (connectionStatus === "degraded") return { label: "Reconnecting", tone: "warn" };
  const attention = kpis.find((item) => item.state === "alert")
    ?? kpis.find((item) => item.state === "warn");
  if (attention) {
    const separator = attention.unit === "µg/m³" ? " " : "";
    return {
      label: attention.condition ?? attention.label,
      measurement: `${attention.value}${separator}${attention.unit}`,
      tone: attention.state
    };
  }
  if (connectionStatus === "waiting" || kpis.every((item) => item.state === "muted")) {
    return { label: "Waiting for readings", tone: "muted" };
  }
  if (kpis.some((item) => item.state === "muted"))
    return { label: "Partial readings", tone: "warn" };
  return { label: "Environment stable", tone: "ok" };
}

export default memo(function DashboardHeader({
  connectionStatus,
  deviceLabel,
  kpis,
  lastError,
  lastReadingAt
}) {
  const summary = stationSummary(kpis, connectionStatus);
  const timestamp = lastReadingAt == null ? null : new Date(lastReadingAt);
  const hasTimestamp = timestamp && Number.isFinite(timestamp.getTime());
  return (
    <header className="stationHero" id="overview" tabIndex={-1}>
      <picture className="heroLandscape">
        <source media="(max-width: 640px)" srcSet={forestSmall} />
        <img src={forest} alt="" width="1440" height="480" fetchPriority="high" />
      </picture>
      <div className="heroContent">
        <p className="stationIdentifier">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <circle cx="12" cy="11" r="1.5" />
            <path d="M8.6 7.7a4.7 4.7 0 0 0 0 6.6m6.8-6.6a4.7 4.7 0 0 1 0 6.6M5.6 4.7a8.8 8.8 0 0 0 0 12.6m12.8-12.6a8.8 8.8 0 0 1 0 12.6M12 14v6" />
          </svg>
          {deviceLabel}
        </p>
        <h1>Indoor conditions</h1>
        <div className="heroMetrics">
          <span className={`condition condition-${summary.tone}`}>
            <span aria-live="polite">{summary.label}</span>
            {summary.measurement && <span>{` · ${summary.measurement}`}</span>}
          </span>
          <span className="readingMeta">
            {hasTimestamp ? (
              <>
                Last reading{" "}
                <time dateTime={timestamp.toISOString()}>
                  {lastReadingFormat.format(timestamp)}
                </time>
              </>
            ) : (
              "No readings yet"
            )}
          </span>
        </div>
        {lastError && (
          <p className="overviewWarning" role="alert">
            {lastError}
          </p>
        )}
      </div>
    </header>
  );
});
