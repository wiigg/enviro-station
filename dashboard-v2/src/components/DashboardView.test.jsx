import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WINDOW_OPTIONS } from "../lib/dashboardConfig";
import DashboardView from "./DashboardView";
import TrendPanels from "./dashboard/TrendPanels";

function renderDashboard(onSelectWindow = vi.fn(), chartData = [], insights = []) {
  render(
    <DashboardView
      axisTickFormatter={(value) => value}
      chartData={chartData}
      connectionStatus="live"
      deviceLabel="Office"
      diagnosticChecks={[
        {
          action: "",
          id: "telemetry",
          label: "Live telemetry",
          state: "ok",
          summary: "Latest reading just now."
        }
      ]}
      diagnosticsSummary="All checks passing"
      diagnosticsTone="ok"
      feedError=""
      feedItems={[]}
      insights={insights}
      insightsError=""
      isLoadingFeed={false}
      isLoadingInsights={false}
      kpis={[
        { label: "PM2.5", value: "6.0", unit: "µg/m³", trend: "Stable", state: "ok" },
        { label: "PM10", value: "12.0", unit: "µg/m³", trend: "Stable", state: "ok" },
        { label: "Temp", value: "22.0", unit: "°C", trend: "Stable", state: "ok" },
        { label: "Humidity", value: "49", unit: "%", trend: "Stable", state: "ok" }
      ]}
      lastError=""
      lastReadingAt={1_800_000_000_000}
      onSelectWindow={onSelectWindow}
      selectedWindow={WINDOW_OPTIONS[0]}
      temperatureDomain={[18, 26]}
      windowOptions={WINDOW_OPTIONS}
    />
  );
  return onSelectWindow;
}

describe("DashboardView", () => {
  it("selects a requested time window", () => {
    const onSelectWindow = renderDashboard();

    fireEvent.click(screen.getByRole("button", { name: "24h" }));

    expect(onSelectWindow).toHaveBeenCalledWith("24h");
  });

  it("shows connection and reading freshness", () => {
    renderDashboard();

    expect(screen.getByRole("status")).toHaveTextContent("Connected");
    expect(screen.getByRole("group", { name: "Time range" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Live" })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
    expect(screen.getByText(/Last reading/)).toBeInTheDocument();
    expect(screen.getByText("Office")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Enviro Station overview" })).toHaveAttribute("href", "#overview");
    expect(screen.getByRole("heading", { name: "Insights" })).toBeInTheDocument();
    expect(screen.getByText("Diagnostics").closest("details")).not.toHaveAttribute("open");
  });

  it("opens each card's chart and switches climate and particle metrics independently", () => {
    const onSelectWindow = renderDashboard(vi.fn(), [
      { timestamp: 1_800_000_000_000, humidity: 49, temperature: 22, pm2: 6, pm10: 12 }
    ]);

    fireEvent.click(screen.getByRole("button", { name: "View humidity trend" }));
    const climate = screen.getByRole("combobox", { name: "Climate chart metric" });
    const particle = screen.getByRole("combobox", { name: "Particle chart metric" });
    expect(climate).toHaveValue("humidity");
    expect(particle).toHaveValue("pm2");
    expect(screen.getByRole("img", { name: "Humidity trend chart" })).toBeInTheDocument();
    expect(document.getElementById("trends")).toHaveFocus();

    fireEvent.click(screen.getByRole("button", { name: /view pm10 trend/i }));
    expect(particle).toHaveValue("pm10");
    expect(climate).toHaveValue("humidity");
    expect(screen.getByRole("img", { name: "PM10 trend chart" })).toBeInTheDocument();
    expect(document.getElementById("particle-trend")).toHaveFocus();

    fireEvent.change(climate, { target: { value: "temperature" } });
    expect(particle).toHaveValue("pm10");
    expect(screen.getByRole("img", { name: "Temperature trend chart" })).toBeInTheDocument();
    fireEvent.change(particle, { target: { value: "pm2" } });
    expect(screen.getByRole("img", { name: "PM2.5 trend chart" })).toBeInTheDocument();
    expect(onSelectWindow).not.toHaveBeenCalled();
  });

  it("plots irregular readings by elapsed time and preserves particle sensor gaps", () => {
    const start = 1_800_000_000_000;
    renderDashboard(vi.fn(), [
      { timestamp: start, pm2: 5, pm2Average: 5, temperature: 20, temperatureAverage: 20 },
      {
        timestamp: start + 30_000, pm2: null, pm2Average: null,
        temperature: 22, temperatureAverage: 21
      },
      {
        timestamp: start + 120_000, pm2: 4, pm2Average: 4,
        temperature: 23, temperatureAverage: 22
      }
    ]);

    expect(screen.getByRole("heading", { name: "Reading trends" })).toBeInTheDocument();
    const temperature = screen.getByRole("img", { name: "Temperature trend chart" });
    const particulate = screen.getByRole("img", { name: "PM2.5 trend chart" });
    expect(temperature.querySelector(".trendReading").getAttribute("d"))
      .toMatch(/^M0,[^L]+L250,[^L]+L1000,/);
    expect(particulate.querySelector(".trendReading").getAttribute("d"))
      .toMatch(/^M0,[^L]+M1000,/);

    const slider = screen.getByRole("slider", { name: "Inspect temperature readings" });
    fireEvent.focus(slider);
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("23.0 °C"));
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("Reading 22.0 °C, 1-minute average 21.0 °C")
    );
  });

  it("inspects individual readings at the same timestamp as the live window advances", () => {
    const start = 1_800_000_000_000;
    const data = [
      { timestamp: start, temperature: 20 },
      { timestamp: start + 30_000, temperature: 21 },
      { timestamp: start + 30_000, temperature: 22 },
      { timestamp: start + 60_000, temperature: 23 }
    ];
    const panels = (chartData) => (
      <TrendPanels chartData={chartData} temperatureDomain={[18, 26]} axisTickFormatter={String} />
    );
    const { rerender } = render(panels(data));
    const slider = screen.getByRole("slider", { name: "Inspect temperature readings" });
    fireEvent.focus(slider);
    fireEvent.change(slider, { target: { value: "1" } });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Reading 21.0 °C"));
    fireEvent.change(slider, { target: { value: "2" } });
    expect(slider).toHaveValue("2");
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Reading 22.0 °C"));

    rerender(panels(data.slice(1)));
    expect(slider).toHaveValue("1");
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Reading 22.0 °C"));
    fireEvent.change(slider, { target: { value: "2" } });
    expect(slider).toHaveAttribute("aria-valuetext", expect.stringContaining("Reading 23.0 °C"));
  });

  it("shows current checks before the operations timeline", () => {
    renderDashboard();

    fireEvent.click(screen.getByText("Diagnostics"));

    expect(screen.getByText("All checks passing")).toBeVisible();
    expect(screen.getByText("Live telemetry")).toBeVisible();
    expect(screen.getByText("Latest reading just now.")).toBeVisible();
    expect(screen.getByText("Recent operations")).toBeVisible();
  });

  it("renders complete long insight messages", () => {
    const message =
      "Indoor temperature is 26.8°C and rose 1.6°C in 10 minutes. Consider lowering the thermostat, increasing ventilation, or using fans to bring the room back into the comfortable 18–26°C range. Continue monitoring until it settles.";

    renderDashboard(vi.fn(), [], [
      {
        id: "temperature-watch",
        kind: "alert",
        message,
        severity: "warn",
        title: "Temperature slightly high"
      }
    ]);

    expect(screen.getByText(message)).toBeVisible();
  });

  it("renders clickable sources for outdoor-informed insights", () => {
    renderDashboard(vi.fn(), [], [
      {
        id: "outdoor-tip",
        topic: "temperature",
        kind: "tip",
        severity: "info",
        title: "Cooler outside",
        message: "Brief ventilation may help.",
        sources: [{ title: "Met Office", url: "https://www.metoffice.gov.uk/" }]
      }
    ]);

    const source = screen.getByRole("link", { name: "Met Office" });
    expect(source).toHaveAttribute("href", "https://www.metoffice.gov.uk/");
  });
});
