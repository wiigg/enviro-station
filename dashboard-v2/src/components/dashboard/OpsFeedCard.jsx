import { memo } from "react";
import "../../styles/details.css";

const diagnosticStateLabel = {
  error: "Action needed",
  ok: "Working",
  pending: "Checking",
  warn: "Check"
};

export default memo(function OpsFeedCard({
  diagnosticChecks,
  diagnosticsSummary,
  diagnosticsTone,
  feedError,
  feedItems,
  isLoadingFeed
}) {
  return (
    <aside className="stationDetails" aria-label="Operations diagnostics">
      <details className="stationDiagnostics">
        <summary className="stationDetailHeader">
          <svg className="stationDetailIcon" viewBox="0 0 24 24" aria-hidden="true">
            <rect x="2.5" y="4.5" width="19" height="15" rx="3" />
            <path d="M5.5 12h3l2-4.5 3 8 2-3.5h3" />
          </svg>
          <span className="stationDetailTitle">Diagnostics</span>
          <span className={`stationSummaryState stationTone-${diagnosticsTone}`}>
            {diagnosticsSummary}
          </span>
          <svg className="stationDisclosure" viewBox="0 0 24 24" aria-hidden="true">
            <path d="m6 9 6 6 6-6" />
          </svg>
        </summary>
        <div className="stationDiagnosticsBody">
          <section aria-labelledby="station-checks-title">
            <h3 className="stationListTitle" id="station-checks-title">System checks</h3>
            <ul className="stationChecks">
              {diagnosticChecks.map((check) => (
                <li className="stationCheck" key={check.id}>
                  <div className="stationCheckHead">
                    <h4>{check.label}</h4>
                    <span className={`stationCheckState stationTone-${check.state}`}>
                      {diagnosticStateLabel[check.state]}
                    </span>
                  </div>
                  <p className="stationDetailText">{check.summary}</p>
                  {check.action && <p className="stationCheckAction">{check.action}</p>}
                </li>
              ))}
            </ul>
          </section>
          <section aria-labelledby="station-operations-title">
            <div className="stationOperationsHead">
              <h3 className="stationListTitle" id="station-operations-title">Recent operations</h3>
              {feedItems.length > 0 && <span>{feedItems.length} shown</span>}
            </div>
            {isLoadingFeed ? (
              <p className="stationNotice" role="status">Loading operations log…</p>
            ) : feedError ? (
              <p className="stationNotice stationNoticeError" role="alert">{feedError}</p>
            ) : feedItems.length ? (
              <ol className="stationEvents">
                {feedItems.map((incident) => (
                  <li className="stationEvent" key={incident.id}>
                    <p className="stationEventTime">{incident.time}</p>
                    <h4>{incident.title}</h4>
                    <p className="stationDetailText">{incident.detail}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="stationNotice">No recent restarts or connection changes.</p>
            )}
          </section>
        </div>
      </details>
    </aside>
  );
});
