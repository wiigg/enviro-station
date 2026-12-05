import { memo } from "react";
import { insightFreshnessWarning } from "../../lib/dashboardDiagnostics";
import "../../styles/details.css";

const kindLabels = { alert: "Alert", tip: "Tip", insight: "Insight" };
const severityLabels = { critical: "Action needed", warn: "Watch", info: "Info" };
const snapshotTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short"
});

function SnapshotTime({ timestamp }) {
  const time = new Date(timestamp);
  return <time dateTime={time.toISOString()}>{snapshotTimeFormat.format(time)}</time>;
}

export default memo(function InsightsCard({
  generatedAt,
  latestReadingAt,
  source,
  insights,
  insightsError,
  isLoadingInsights
}) {
  const sourceLabel = source === "rules" ? "Station rules" : source === "openai" ? "AI analysis" : "";
  const warning = insightFreshnessWarning(generatedAt, latestReadingAt);

  return (
    <aside className="stationDetails insightPanel" aria-labelledby="station-insights-title">
      <header className="stationDetailHeader">
        <svg className="stationDetailIcon" viewBox="0 0 24 24" aria-hidden="true">
          <path d="M9 18h6m-5 3h4M9 15.5c0-2.5-3-3.2-3-7a6 6 0 0 1 12 0c0 3.8-3 4.5-3 7Z" />
        </svg>
        <h2 id="station-insights-title" className="stationDetailTitle">Insights</h2>
      </header>
      {(generatedAt || latestReadingAt || sourceLabel) ? (
        <div className="stationInsightContext">
          {sourceLabel && <span>{sourceLabel}</span>}
          {generatedAt && <span>Snapshot generated <SnapshotTime timestamp={generatedAt} /></span>}
          {latestReadingAt && <span>Readings through <SnapshotTime timestamp={latestReadingAt} /></span>}
        </div>
      ) : null}
      {warning && <p className="stationNotice stationNoticeWarning">{warning.summary}</p>}
      {insights.length ? (
        <ul className="stationInsights">
          {insights.map((insight) => (
            <li key={insight.id} className="stationInsight">
              <div className="stationInsightMeta">
                <span>{kindLabels[insight.kind] ?? "Insight"}</span>
                <span className={`stationSeverity stationTone-${insight.severity}`}>
                  {severityLabels[insight.severity] ?? "Info"}
                </span>
              </div>
              <h3 className="stationInsightTitle">{insight.title}</h3>
              <p className="stationDetailText">{insight.message}</p>
              {insight.sources?.length ? (
                <ul className="stationSources" aria-label="Sources">
                  {insight.sources.map((source) => (
                    <li key={source.url}>
                      <a href={source.url} target="_blank" rel="noreferrer">
                        {source.title}
                      </a>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      ) : isLoadingInsights ? (
        <p className="stationNotice" role="status">Loading insights…</p>
      ) : !insightsError ? (
        <p className="stationNotice">No active insights.</p>
      ) : null}
      {insightsError && (
        <p className="stationNotice stationNoticeError" role="alert">
          {insightsError}{insights.length > 0 && " Showing the last available insights."}
        </p>
      )}
    </aside>
  );
});
