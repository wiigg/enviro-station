import { useCallback, useState } from "react";
import { fetchEndpointJSON } from "../lib/dashboardApi";
import {
  INSIGHT_MAX_ITEMS,
  INSIGHT_POLL_INTERVAL_MS
} from "../lib/dashboardConfig";
import { normalizeInsight } from "../lib/dashboardTransforms";
import { useSelfSchedulingPoll } from "./useSelfSchedulingPoll";

function snapshotTimestamp(value, multiplier = 1) {
  if (!Number.isFinite(value) || value <= 0) return null;
  const ms = new Date(value * multiplier).getTime();
  return Number.isFinite(ms) ? ms : null;
}

export function useInsightsData(backendBaseUrl) {
  const [snapshot, setSnapshot] = useState({
    insights: [],
    insightGeneratedAt: null,
    insightLatestReadingAt: null,
    insightSource: "",
    insightTrigger: ""
  });
  const [insightsError, setInsightsError] = useState("");
  const [isLoadingInsights, setIsLoadingInsights] = useState(true);

  const pollInsights = useCallback(
    async ({ signal, isClosed }) => {
      try {
        const insightsUrl = `${backendBaseUrl}/api/insights?limit=${INSIGHT_MAX_ITEMS}`;
        const payload = await fetchEndpointJSON({
          backendBaseUrl,
          endpointName: "Insights endpoint",
          requestUrl: insightsUrl,
          signal,
          unavailableMessage: "Insights are currently unavailable.",
          warningLabel: "Insights"
        });

        if (isClosed()) {
          return;
        }

        if (!Array.isArray(payload.insights)) {
          throw new Error("Insights response is missing the snapshot items");
        }
        const nextInsights = payload.insights
          .map(normalizeInsight)
          .filter(Boolean)
          .slice(0, INSIGHT_MAX_ITEMS);
        if (payload.insights.length && !nextInsights.length) {
          throw new Error("Insights response contains no valid items");
        }
        setSnapshot({
          insights: nextInsights,
          insightGeneratedAt: snapshotTimestamp(payload.generated_at),
          insightLatestReadingAt: snapshotTimestamp(payload.latest_reading_at, 1000),
          insightSource: typeof payload.source === "string" ? payload.source : "",
          insightTrigger: typeof payload.trigger === "string" ? payload.trigger : ""
        });
        setInsightsError("");
      } catch (error) {
        if (isClosed() || signal.aborted) {
          return;
        }
        const diagnostic = error instanceof Error ? error.message : "failed to load insights";
        console.error("Insights fetch error", diagnostic);
        setInsightsError("Insights are currently unavailable.");
      } finally {
        if (!isClosed()) {
          setIsLoadingInsights(false);
        }
      }
    },
    [backendBaseUrl]
  );

  useSelfSchedulingPoll(pollInsights, INSIGHT_POLL_INTERVAL_MS);

  return { ...snapshot, insightsError, isLoadingInsights };
}
