import { memo, useEffect, useState } from "react";

const sections = [
  { id: "overview", label: "Overview" },
  { id: "trends", label: "Trends" },
  { id: "insights", label: "Insights" }
];

const connectionLabels = {
  live: "Connected",
  offline: "Data stale",
  degraded: "Reconnecting",
  waiting: "Waiting for data",
  connecting: "Connecting"
};

export default memo(function DashboardNav({ connectionStatus }) {
  const [active, setActive] = useState("overview");

  useEffect(() => {
    const targets = sections.map(({ id }) => document.getElementById(id));
    let frame = 0;
    function update() {
      frame = 0;
      let section = "overview";
      for (const target of targets) {
        if (target && target.getBoundingClientRect().top <= 150) section = target.id;
      }
      if (
        window.scrollY > 0 &&
        window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2
      ) {
        // Short pages can clamp multiple anchor links to the same scroll position.
        const anchor = document.getElementById(window.location.hash.slice(1));
        const linked = anchor && targets.find((target) => target?.contains(anchor));
        const top = anchor?.getBoundingClientRect().top;
        section = linked && top >= 0 && top < window.innerHeight ? linked.id : "insights";
      }
      setActive(section);
    }
    function schedule() {
      if (!frame) frame = window.requestAnimationFrame(update);
    }
    update();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.addEventListener("hashchange", schedule);
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("hashchange", schedule);
    };
  }, []);

  return (
    <header className="masthead">
      <a className="skipLink" href="#overview">
        Skip to dashboard
      </a>
      <div className="mastheadInner">
        <a className="brand" href="#overview" aria-label="Enviro Station overview">
          <img src="/enviro-station-logo.svg" alt="" width="36" height="36" />
          <span>Enviro Station</span>
        </a>
        <nav className="sectionNav" aria-label="Dashboard sections">
          {sections.map(({ id, label }) => (
            <a key={id} href={`#${id}`} aria-current={active === id ? "location" : undefined}>
              {label}
            </a>
          ))}
        </nav>
        <span className={`connection connection-${connectionStatus}`} role="status">
          {connectionLabels[connectionStatus] ?? "Connecting"}
        </span>
      </div>
    </header>
  );
});
