import { fireEvent, render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { WINDOW_OPTIONS_BY_ID } from "../../lib/dashboardConfig";
import TrendPanels from "./TrendPanels";

const start = 1_800_000_000_000;
const chartData = [
  { timestamp: start, temperature: 20, humidity: 39, humidityAverage: 39, pm2: 4, pm2Average: 4, pm10: 10, pm10Average: 10 },
  { timestamp: start + 30_000, temperature: 21, humidity: null, humidityAverage: null },
  { timestamp: start + 60_000, temperature: 22, humidity: 41, humidityAverage: 40, pm2: 8, pm2Average: 6, pm10: 24, pm10Average: 17 }
];

function renderTrends(windowId, props) {
  return render(
    <TrendPanels
      chartData={chartData}
      temperatureDomain={[18, 26]}
      axisTickFormatter={String}
      selectedWindow={WINDOW_OPTIONS_BY_ID[windowId]}
      {...props}
    />
  );
}

describe("trend series labels", () => {
  it.each([
    ["live", "pm2", "PM2.5", "1-minute average", "8.0", "6.0"],
    ["1h", "pm2", "PM2.5", "5-minute average", "8.0", "6.0"],
    ["24h", "pm2", "PM2.5", "1-hour average", "8.0", "6.0"],
    ["7d", "pm2", "PM2.5", "6-hour average", "8.0", "6.0"],
    ["live", "pm10", "PM10", "1-minute average", "24.0", "17.0"],
    ["24h", "pm10", "PM10", "1-hour average", "24.0", "17.0"]
  ])("inspects the %s %s series", (id, particleMetric, title, average, value, mean) => {
    renderTrends(id, { particleMetric });
    const chart = screen.getByRole("img", { name: `${title} trend chart` });
    const reading = id === "live" ? `${title} reading` : `Peak ${title}`;
    expect(chart).toHaveAccessibleDescription(expect.stringContaining(`${reading} (solid) and ${average} (dashed)`));
    expect(chart.querySelector(".trendReading").getAttribute("d")).toMatch(/^M[^L]+M/);
    const panel = within(chart.closest("article"));
    expect(panel.getByText(reading)).toBeVisible();
    expect(panel.getByText(average)).toBeVisible();

    const slider = panel.getByRole("slider", { name: `Inspect ${title} ${id === "live" ? "readings" : "peaks"}` });
    fireEvent.focus(slider);
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining(`${reading} ${value} µg/m³, ${average} ${mean} µg/m³`)
    );
    expect(panel.getByText(`${value} µg/m³`).parentElement).toHaveTextContent(reading);
    expect(panel.getByText(`${mean} µg/m³`).parentElement).toHaveTextContent(average);
  });

  it("offers both particle sizes even when the sensor is unavailable", () => {
    const onSelectParticleMetric = vi.fn();
    renderTrends("24h", {
      particleMetric: "pm10", onSelectParticleMetric,
      chartData: [{ timestamp: start, temperature: 20 }]
    });
    expect(screen.getByText("Particle sensor unavailable.")).toBeVisible();
    const chooser = screen.getByRole("combobox", { name: "Particle chart metric" });
    expect(chooser).toHaveValue("pm10");
    expect(within(chooser).getAllByRole("option").map((option) => option.text)).toEqual(["PM2.5", "PM10"]);
    fireEvent.change(chooser, { target: { value: "pm2" } });
    expect(onSelectParticleMetric).toHaveBeenCalledWith("pm2");
  });

  it("inspects humidity with a percentage axis and preserves missing samples", () => {
    const onSelectPrimaryMetric = vi.fn();
    renderTrends("24h", { primaryMetric: "humidity", onSelectPrimaryMetric });
    const chart = screen.getByRole("img", { name: "Humidity trend chart" });
    expect(chart.querySelector(".trendReading").getAttribute("d")).toMatch(/^M[^L]+M/);
    const panel = within(chart.closest("article"));
    expect(panel.getByRole("heading", { name: "Humidity" })).toBeInTheDocument();
    const slider = panel.getByRole("slider", { name: "Inspect humidity readings" });
    fireEvent.focus(slider);
    expect(slider).toHaveAttribute(
      "aria-valuetext",
      expect.stringContaining("Humidity 41.0%, 1-hour average 40.0%")
    );
    const chooser = panel.getByRole("combobox", { name: "Climate chart metric" });
    expect(chooser).toHaveValue("humidity");
    fireEvent.change(chooser, { target: { value: "temperature" } });
    expect(onSelectPrimaryMetric).toHaveBeenCalledWith("temperature");
  });
});
