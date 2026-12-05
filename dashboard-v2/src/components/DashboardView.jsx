import { useCallback, useState } from "react";
import DashboardHeader from "./dashboard/DashboardHeader";
import DashboardNav from "./dashboard/DashboardNav";
import InsightsCard from "./dashboard/InsightsCard";
import KpiGrid from "./dashboard/KpiGrid";
import OpsFeedCard from "./dashboard/OpsFeedCard";
import TrendPanels from "./dashboard/TrendPanels";
import WindowControls from "./dashboard/WindowControls";

export default function DashboardView({
  axisTickFormatter,
  chartData,
  chartReadings,
  connectionStatus,
  deviceLabel,
  diagnosticChecks,
  diagnosticsSummary,
  diagnosticsTone,
  feedError,
  feedItems,
  insightGeneratedAt,
  insightLatestReadingAt,
  insightSource,
  insights,
  insightsError,
  isLoadingFeed,
  isLoadingInsights,
  kpis,
  lastError,
  lastReadingAt,
  onSelectWindow,
  selectedWindow,
  temperatureDomain,
  windowOptions
}) {
  const [primaryMetric, setPrimaryMetric] = useState("temperature");
  const [particleMetric, setParticleMetric] = useState("pm2");
  const inspectMetric = useCallback((metric) => {
    const isParticle = metric === "pm2" || metric === "pm10";
    if (isParticle) setParticleMetric(metric);
    else setPrimaryMetric(metric);

    const targetId = isParticle ? "particle-trend" : "trends";
    document.getElementById(targetId)?.focus({ preventScroll: true });
    window.location.assign(`#${targetId}`);
  }, []);

  return (
    <div className="shell">
      <DashboardNav connectionStatus={connectionStatus} />
      <main className="layout">
        <DashboardHeader
          connectionStatus={connectionStatus}
          deviceLabel={deviceLabel}
          kpis={kpis}
          lastError={lastError}
          lastReadingAt={lastReadingAt}
        />

        <KpiGrid
          kpis={kpis}
          readings={chartReadings}
          windowId={selectedWindow.id}
          onInspectMetric={inspectMetric}
        />

        <div id="trends" tabIndex={-1}>
          <TrendPanels
            axisTickFormatter={axisTickFormatter}
            chartData={chartData}
            temperatureDomain={temperatureDomain}
            selectedWindow={selectedWindow}
            primaryMetric={primaryMetric}
            onSelectPrimaryMetric={setPrimaryMetric}
            particleMetric={particleMetric}
            onSelectParticleMetric={setParticleMetric}
          >
            <WindowControls
              onSelectWindow={onSelectWindow}
              selectedWindowId={selectedWindow.id}
              windowOptions={windowOptions}
            />
          </TrendPanels>
        </div>

        <section
          className="intelligenceSection"
          id="insights"
          aria-label="Insights and diagnostics"
        >
          <InsightsCard
            generatedAt={insightGeneratedAt}
            latestReadingAt={insightLatestReadingAt}
            source={insightSource}
            insights={insights}
            insightsError={insightsError}
            isLoadingInsights={isLoadingInsights}
          />
          <OpsFeedCard
            diagnosticChecks={diagnosticChecks}
            diagnosticsSummary={diagnosticsSummary}
            diagnosticsTone={diagnosticsTone}
            feedError={feedError}
            feedItems={feedItems}
            isLoadingFeed={isLoadingFeed}
          />
        </section>
      </main>
    </div>
  );
}
