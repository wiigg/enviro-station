import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "../App";

const now = Date.UTC(2026, 11, 5, 21, 4);
const generatedAt = now - 45 * 60_000;
const pmInsight = {
  topic: "air_quality", kind: "insight", severity: "info",
  title: "Particulate levels", message: "PM2.5 was 6.0 µg/m³."
};

describe("dashboard insight snapshots", () => {
  let snapshot;
  let readings;
  let stream;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible");
    vi.stubGlobal("EventSource", class extends EventTarget {
      constructor() {
        super();
        stream = this;
      }
      close() {}
    });
    snapshot = {
      generated_at: generatedAt, latest_reading_at: generatedAt / 1000 - 30,
      trigger: "event", source: "rules", insights: [pmInsight]
    };
    readings = [{ timestamp: now, temperature: 21, humidity: 50, pm2: 1, pm10: 3 }];
    vi.stubGlobal("fetch", vi.fn(async (url) => {
      const path = new URL(url).pathname;
      if (path === "/api/insights") return Response.json(snapshot);
      if (path === "/api/ops/events") return Response.json({ events: [] });
      if (path === "/api/readings") return Response.json({ readings });
      throw new Error(`Unexpected request ${path}`);
    }));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function openPanel() {
    await act(async () => { render(<App />); });
    return within(screen.getByRole("complementary", { name: "Insights" }));
  }

  it("keeps a dated snapshot's badges and advice together as live readings and ranges change", async () => {
    const panel = await openPanel();
    expect(panel.getByText("Station rules")).toBeVisible();
    expect(panel.getByText(/Snapshot generated/).querySelector("time")).toHaveAttribute(
      "datetime", new Date(generatedAt).toISOString()
    );
    expect(panel.getByText(/Readings through/).querySelector("time")).toHaveAttribute(
      "datetime", new Date(snapshot.latest_reading_at * 1000).toISOString()
    );
    const criticalReading = { ...readings[0], pm2: 20, timestamp: now + 10_000 };
    act(() => stream.dispatchEvent(new MessageEvent("reading", { data: JSON.stringify(criticalReading) })));
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "24h" })); });
    expect(panel.getByText("Info")).toBeVisible();
    expect(panel.getByText(pmInsight.message)).toBeVisible();
    expect(panel.queryByText("Action needed")).not.toBeInTheDocument();
  });

  it("marks stale readings after a fresh analysis and accepts snapshots from an older backend", async () => {
    snapshot = { ...snapshot, source: "openai", generated_at: now, latest_reading_at: (now - 3 * 3_600_000) / 1000 };
    const panel = await openPanel();
    expect(panel.getByText("AI analysis")).toBeVisible();
    expect(panel.getByText(/newest reading in this analysis is from 3h ago/i)).toBeVisible();

    delete snapshot.latest_reading_at;
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(panel.queryByText(/Readings through/)).not.toBeInTheDocument();
    expect(panel.getByText(/Snapshot generated/)).toBeVisible();
    expect(panel.getByText(pmInsight.message)).toBeVisible();
  });

  it("keeps missing particle readings excluded when a chart loads older data", async () => {
    readings = [{ ...readings[0], pm_available: false }];
    const panel = await openPanel();
    expect(panel.queryByText(pmInsight.message)).not.toBeInTheDocument();
    readings = [{ ...readings[0], pm_available: true, timestamp: now - 60_000 }];
    await act(async () => { fireEvent.click(screen.getByRole("button", { name: "24h" })); });
    expect(panel.queryByText(pmInsight.message)).not.toBeInTheDocument();
  });
});
