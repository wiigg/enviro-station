import { useMemo } from "react";
import { buildKpis } from "../lib/readings";
import { resolveBackendBaseUrl } from "../lib/dashboardApi";
import { DASHBOARD_DEVICE_LABEL, WINDOW_OPTIONS } from "../lib/dashboardConfig";
import { buildDashboardDiagnostics } from "../lib/dashboardDiagnostics";
import {
  buildTrendChartData,
  computeTemperatureDomain,
  filterVisibleReadings,
  downsampleReadings
} from "../lib/dashboardTransforms";
import { useInsightsData } from "./useInsightsData";
import { useOpsFeedData } from "./useOpsFeedData";
import { useReadingsData } from "./useReadingsData";

export function useDashboardData() {
  const backendBaseUrl = useMemo(() => resolveBackendBaseUrl(), []);

  const {
    windowId,
    setWindowId,
    selectedWindow,
    readings,
    latestReading,
    connectionStatus,
    lastError
  } = useReadingsData(backendBaseUrl);
  const {
    insights,
    insightsError,
    insightGeneratedAt,
    insightLatestReadingAt,
    insightSource,
    isLoadingInsights,
    insightTrigger
  } = useInsightsData(backendBaseUrl);
  const { feedItems, feedError, isLoadingFeed } = useOpsFeedData(backendBaseUrl);

  const visibleReadings = useMemo(
    () => filterVisibleReadings(readings, selectedWindow.rangeMs),
    [readings, selectedWindow.rangeMs]
  );

  const chartReadings = useMemo(
    () => downsampleReadings(visibleReadings, selectedWindow.chartPoints),
    [visibleReadings, selectedWindow.chartPoints]
  );

  const kpis = useMemo(() => buildKpis(readings, windowId), [readings, windowId]);
  const lastReadingAt = latestReading?.timestamp ?? null;
  const particulateAvailable = latestReading?.pmAvailable ?? null;
  const visibleInsights = useMemo(
    () =>
      particulateAvailable === false
        ? insights.filter((insight) => insight.topic !== "air_quality")
        : insights,
    [insights, particulateAvailable]
  );

  const diagnostics = useMemo(
    () =>
      buildDashboardDiagnostics({
        connectionStatus,
        feedError,
        feedItems,
        insightGeneratedAt,
        insightLatestReadingAt,
        insightTrigger,
        insights: visibleInsights,
        insightsError,
        isLoadingFeed,
        isLoadingInsights,
        lastError,
        lastReadingAt,
        particulateAvailable
      }),
    [
      visibleInsights,
      connectionStatus,
      feedError,
      feedItems,
      insightGeneratedAt,
      insightLatestReadingAt,
      insightTrigger,
      insightsError,
      isLoadingFeed,
      isLoadingInsights,
      lastError,
      lastReadingAt,
      particulateAvailable
    ]
  );

  const chartData = useMemo(
    () =>
      buildTrendChartData(
        visibleReadings,
        chartReadings,
        selectedWindow.trendAverageWindowMs
      ),
    [chartReadings, selectedWindow.trendAverageWindowMs, visibleReadings]
  );

  const temperatureDomain = useMemo(
    () => computeTemperatureDomain(visibleReadings),
    [visibleReadings]
  );

  const axisTickFormatter = useMemo(() => {
    const format = new Intl.DateTimeFormat(undefined, windowId === "7d"
      ? { month: "short", day: "numeric" }
      : { hour: "2-digit", minute: "2-digit" });
    return (timestamp) => {
      const date = new Date(timestamp);
      return Number.isNaN(date.getTime()) ? "" : format.format(date);
    };
  }, [windowId]);

  return {
    axisTickFormatter,
    chartData,
    chartReadings,
    connectionStatus,
    diagnosticChecks: diagnostics.checks,
    diagnosticsSummary: diagnostics.summary,
    diagnosticsTone: diagnostics.tone,
    deviceLabel: DASHBOARD_DEVICE_LABEL,
    feedError,
    feedItems,
    insights: visibleInsights,
    insightGeneratedAt,
    insightLatestReadingAt,
    insightSource,
    insightsError,
    isLoadingFeed,
    isLoadingInsights,
    kpis,
    lastError,
    lastReadingAt,
    onSelectWindow: setWindowId,
    selectedWindow,
    temperatureDomain,
    windowOptions: WINDOW_OPTIONS
  };
}
