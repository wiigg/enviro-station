# Dashboard v2

The overview names the condition that most needs attention and shows its measured value. Alerts take priority over warnings. The sensor cards show the latest particle, temperature, and humidity readings.

Select any sensor card to open its trend. The two charts have independent selectors for temperature or humidity and for PM2.5 or PM10. Both use the selected time range. The particle chart shows individual readings in Live and the highest value for the selected particle size in each historical time bucket. Its dashed line averages the underlying readings, and the legend gives the averaging interval.

Choose a range under Reading trends to update the charts and sensor comparisons. Hover or touch a chart to inspect a sample, or focus the chart and use the arrow keys. Open Diagnostics to inspect system checks and recent operations.

Insights shows when the station readings were taken, when they were analyzed, and whether the analysis used AI or station rules. The dashboard checks for new insights every minute while visible. A material change from a published particle reading can clear or replace its card on the next check.

## Environment

All dashboard variables are optional. To override the defaults, copy
`dashboard-v2/.env.example` to `.env` in the same directory.

```bash
VITE_BACKEND_URL=
VITE_READ_API_KEY=
VITE_DEVICE_ID=
VITE_DEVICE_LABEL=Primary station
```

`VITE_READ_API_KEY` is sent on read API fetches and appended to the SSE URL as
`read_key` so the realtime stream still works when backend `READ_API_KEY` is set.
`VITE_DEVICE_ID` scopes history, live-buffer reads, and the SSE stream to one device.
`VITE_DEVICE_LABEL` provides a human-readable station or room name in the header.
For production Fly deployments, prefer the same-origin Nginx proxy in
`deploy/fly/dashboard.fly.toml`; it injects `READ_API_KEY` server-side so the
read key is not embedded in browser JavaScript.

`VITE_BACKEND_URL` overrides the API address. Local Vite development defaults
to port 8080 on localhost. Hosted builds default to the dashboard's own origin.

## Data loading behaviour

- History charts use capped time-range API queries (`from`/`to`/`max_points`) backed by server-side device-scoped buckets.
- React renders the charts directly as SVG. Axes use elapsed time, and particle sensor outages appear as gaps.
- Client-side chart downsampling uses multi-metric LTTB-style selection so particulate, temperature, and humidity spikes are less likely to disappear.
- Opening `Live` reads the backend’s in-memory buffer and connects to SSE. Historical windows load from Postgres on first selection.
- SSE updates the charts between durable writes. The selected historical window checks Postgres every 30 minutes to match the default device batch interval. Background tabs pause those checks and fetch overdue history when visible again.
- Ops feed reads the backend live ops buffer and refreshes every 5 minutes to avoid keeping Postgres compute warm.

## Container reverse proxy

The production image requires HTTP Basic Auth for the dashboard and its proxied
`/api/*` routes. For local Docker runs, bind-mount a worker-readable htpasswd
file read-only at `/etc/nginx/.htpasswd`. The Vite development server runs
without the viewer login. See the [Fly deployment guide](../deploy/fly/README.md#dashboard)
for account creation and password changes.

Example runtime env:

```bash
API_UPSTREAM=http://api.internal:8080
READ_API_KEY=shared-read-key
```

This keeps browser traffic same-origin while backend access stays server-side.

## Run

```bash
cd dashboard-v2
npm install
npm run dev
```

## Build

```bash
npm run build
```
