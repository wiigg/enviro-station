import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { buildKpis } from "../../lib/readings";
import DashboardHeader from "./DashboardHeader";

function header(sample, connectionStatus = "live") {
  const readings = sample ? [{
    timestamp: 1_800_000_000_000,
    pmAvailable: true,
    pm2: 1,
    pm10: 2,
    temperature: 21,
    humidity: 45,
    ...sample
  }] : [];
  render(<DashboardHeader kpis={buildKpis(readings)} connectionStatus={connectionStatus} />);
}

describe("station condition summary", () => {
  it.each([
    [{ humidity: 39 }, "Low humidity", "39%", "warn"],
    [{ humidity: 39.8 }, "Low humidity", "39.8%", "warn"],
    [{ humidity: 39.9999 }, "Low humidity", "<40%", "warn"],
    [{ humidity: 70 }, "High humidity", "70%", "alert"],
    [{ temperature: 18 }, "Low temperature", "18.0°C", "warn"],
    [{ temperature: 30 }, "High temperature", "30.0°C", "alert"],
    [{ pm2: 15 }, "Elevated PM2.5", "15.0 µg/m³", "warn"],
    [{ pm2: 15.04 }, "High PM2.5", "15.04 µg/m³", "alert"],
    [{ pm10: 46 }, "High PM10", "46.0 µg/m³", "alert"]
  ])("names the condition for %j", (sample, condition, value, tone) => {
    header(sample);
    const summary = screen.getByText(condition).parentElement;
    expect(summary).toHaveTextContent(`${condition} · ${value}`);
    expect(summary).toHaveClass(`condition-${tone}`);
  });

  it("prioritizes an alert over an earlier warning", () => {
    header({ pm2: 10, humidity: 24 });
    expect(screen.getByText("Low humidity").parentElement).toHaveTextContent("24%");
  });

  it.each([
    ["offline", { humidity: 39 }, "Stale readings"],
    ["degraded", { humidity: 39 }, "Reconnecting"],
    ["waiting", null, "Waiting for readings"],
    ["live", { pmAvailable: false }, "Partial readings"],
    ["live", { humidity: 40 }, "Environment stable"]
  ])("handles %s telemetry (%j)", (status, sample, label) => {
    header(sample, status);
    expect(screen.getByText(label)).toBeInTheDocument();
  });
});
