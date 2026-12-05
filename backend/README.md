# Backend Ingest Service

Go service for Enviro Station ingest, storage, streaming, and insights.
Ingest endpoints require `INGEST_API_KEY`; read endpoints are optionally protected
with `READ_API_KEY` and rate-limited by client IP by default.
Send reading timestamps as integers. Both JSON numbers and the Pi's integer
strings are accepted.

## Endpoints

- `POST /api/live` (requires `X-API-Key`; updates the live stream without writing Postgres)
- `GET /api/live/status` (requires `X-API-Key`; optional `device_id`; returns live stream subscriber count)
- `POST /api/ingest` (requires `X-API-Key`)
- `POST /api/ingest/batch` (requires `X-API-Key`; durable batch write to Postgres)
- `GET /api/stream` (SSE; optional `device_id`)
- `GET /api/readings?limit=100`
- `GET /api/readings?from=...&to=...&max_points=...`
- `GET /api/readings?limit=100&source=live`
- `GET /api/insights?limit=3`
- `GET /api/ops/events?limit=30`
- `GET /api/ops/events?limit=30&source=live`
- `GET /health`
- `GET /ready`

### Readings query modes

`GET /api/readings` supports three query modes:
- `limit` mode: latest N rows, e.g. `?limit=100`
- `range` mode: explicit time window with bounded payload, e.g.
  `?from=1738886400000&to=1738972800000&max_points=1440`
- `live` mode: in-memory live buffer, e.g. `?limit=900&source=live`
- optional `device_id` filters live buffer, SSE stream, and range results

Range mode notes:
- `from` and `to` must be provided together
- timestamps may be unix seconds or milliseconds
- `from` must be less than `to`
- `max_points` must be between `1` and `2500` (default `1000`)
- range results are time-bucketed aggregates for one device, not raw row samples
- if `device_id` is omitted, range mode uses the latest device found in the requested window
- particulate buckets return averages in `pm1`/`pm2`/`pm10` and peaks in `pm1_max`/`pm2_max`/`pm10_max`
- `pm_available=false` marks cached PMS5003 fallback values; range aggregation excludes them from particulate averages and peaks
- a range bucket's `timestamp` and `latest_pm_available` describe its final sample. Its `pm_available` indicates whether any sample supplied valid particulate measurements
- comfort and gas buckets use averages

## Environment

- `PORT` (default: `8080`)
- `CORS_ALLOW_ORIGIN` (default: `*`; set explicit origins for production)
- `INGEST_API_KEY` (required)
- `READ_API_KEY` (optional; when set, read endpoints require `X-Read-API-Key`, `X-API-Key`, `read_key`, or `read_api_key` cookie)
- `READ_RATE_LIMIT_REQUESTS` (default: `60`; set `0` to disable read rate limiting)
- `READ_RATE_LIMIT_WINDOW` (default: `1m`)
- `DATABASE_URL` (required for durable history and insights persistence)
- `DATABASE_CONNECT_ON_START` (default: `true`; set `false` on Fly to keep live/status cold starts from waking Neon)
- `DATABASE_RECONNECT_INTERVAL` (default: `30s`)
- `PG_MAX_CONNS` (default: `10`)
- `OPS_DEVICE_OFFLINE_TIMEOUT` (default: `45s`)
- `OPS_MONITOR_INTERVAL` (default: `5s`)
- `TRUST_PROXY_HEADERS` (default: `false`)
- `LIVE_BUFFER_LIMIT` (default: `3600`)
- `OPENAI_API_KEY` (optional; enables `/api/insights`)
- `OPENAI_INSIGHTS_MODEL` (default: `gpt-5.6-luna`)
- `OPENAI_INSIGHTS_REASONING_EFFORT` (default: `medium`)
- `OPENAI_BASE_URL` (default: `https://api.openai.com/v1`)
- `OPENAI_INSIGHTS_MAX` (default: `3`; hard-capped at `3`)
- `OPENAI_INSIGHTS_ANALYSIS_LIMIT` (default: `900`)
- `OPENAI_INSIGHTS_REFRESH_INTERVAL` (default: `1h`; maximum age before a scheduled refresh)
- `OPENAI_INSIGHTS_EVENT_MIN_INTERVAL` (default: `30m`; coalesces warning-boundary chatter while critical escalations and particle-sensor loss still refresh immediately)
- `OPENAI_INSIGHTS_DAILY_LIMIT` (default: `48`; per-process UTC-day ceiling with headroom for hourly and event-triggered model calls, then deterministic insights continue)
- `OPENAI_INSIGHTS_PM2_TRIGGER` (default: `8`)
- `OPENAI_INSIGHTS_PM10_TRIGGER` (default: `30`)
- `OPENAI_INSIGHTS_PM2_DELTA_TRIGGER` (default: `5`; 10 minute material-change threshold)
- `OPENAI_INSIGHTS_PM10_DELTA_TRIGGER` (default: `15`; 10 minute material-change threshold)
- `OPENAI_INSIGHTS_HUMIDITY_LOW_TRIGGER` (default: `40`)
- `OPENAI_INSIGHTS_HUMIDITY_HIGH_TRIGGER` (default: `60`)
- `OPENAI_INSIGHTS_HUMIDITY_DELTA_TRIGGER` (default: `8`; 10 minute material-change threshold)
- `OPENAI_INSIGHTS_TEMPERATURE_LOW_TRIGGER` (default: `18`)
- `OPENAI_INSIGHTS_TEMPERATURE_HIGH_TRIGGER` (default: `26`)
- `OPENAI_INSIGHTS_TEMPERATURE_DELTA_TRIGGER` (default: `1.5`; 10 minute material-change threshold)
- `OPENAI_INSIGHTS_ANALYZE_TIMEOUT` (default: `40s`; covers an optional cache-miss outdoor API refresh plus insight generation)
- `OUTDOOR_LOCATION` (optional backend-only secret; enables outdoor weather and air-quality context, e.g. a UK postcode)
- `OUTDOOR_REFRESH_INTERVAL` (default: `2h`)
- `OUTDOOR_MAX_AGE` (default: `3h`; older context is excluded from insights and is always kept beyond the refresh interval)
- `OUTDOOR_REQUEST_TIMEOUT` (default: `20s`)
- `RETENTION_ENABLED` (default: `true`)
- `RETENTION_RUN_ON_START` (default: `true`; set `false` when database connection is lazy)
- `RETENTION_DAYS` (default: `14`)
- `RETENTION_BATCH_SIZE` (default: `5000`)
- `RETENTION_INTERVAL` (default: `24h`)

Use `backend/.env.example` as the baseline and export/set values in your runtime environment.
For browser dashboards, the Vite app can send `VITE_READ_API_KEY`; SSE uses the
`read_key` query parameter because browsers cannot attach custom EventSource headers.
For public deployments, prefer a same-origin proxy or cookie flow so the read key is
not embedded in the JavaScript bundle.

### Outdoor location privacy

Treat `OUTDOOR_LOCATION` as a backend-only secret. Set it at runtime with Fly
secrets (or an untracked local `.env`) and leave its `.env.example` assignment
blank. Its value must never appear in tracked configuration, logs, model prompts,
API responses, browser payloads, tests, or Git history.

The backend sends the normalised postcode only to Postcodes.io for resolution.
It rounds the returned coordinates to two decimal places before sending them
only to Open-Meteo; the insight model receives outdoor measurements but no
location or coordinates. `scripts/check-location-privacy.sh` rejects
secret-bearing runtime files from the tracked tree and scans location-shaped
content throughout reachable Git history.

## Run

```bash
cd backend
cp .env.example .env
go run ./cmd/server
```

`cmd/server` auto-loads `.env` when present.

## Fly

Use `deploy/fly/backend.fly.toml` as the Fly template. It keeps one small Machine
warm for reliable live telemetry, uses `fly scale count 1` as the scale-out cap,
reduces Neon connection pressure, and sets `DATABASE_CONNECT_ON_START=false`.

The API accepts up to 8 active dashboard streams per process and 2 per client IP,
across all device filters. With Fly's 20-request limit, at least 12 slots remain
available to uploads and other requests. Extra stream requests receive HTTP 429
at the client limit or HTTP 503 when the process is full, with a `Retry-After`
of 15 seconds. Closing a stream immediately frees its slot.

## Data retention

Raw readings retention is managed automatically by the backend process.
By default, readings older than 14 days are deleted in batches every 24 hours.
With `DATABASE_CONNECT_ON_START=false` and `RETENTION_RUN_ON_START=false`,
retention runs only after the process remains up for the configured interval
following a durable database access.

## Live vs durable ingestion

- `POST /api/live` updates the in-memory live buffer and SSE stream immediately.
- `POST /api/ingest` falls back to live-only acceptance when Postgres is unavailable.
- `POST /api/ingest/batch` acknowledges committed batches with `persisted: true`. If the durable store is unavailable, it returns HTTP 503 and the device keeps the batch on disk for retry. Upgrade the backend before the device when rolling out this acknowledgement.
- `GET /api/readings?source=live` reads from the in-memory live buffer without touching Postgres.
- `GET /api/ops/events?source=live` reads from the in-memory ops buffer without touching Postgres.
- `GET /api/readings` reads persisted history from Postgres.
- Unfiltered range queries merge legacy `default` rows with the latest device id for continuity after device id rollout.
- If Postgres is unavailable at boot, the API starts in live-only mode and retries the database in the background.
- Durable writes are idempotent by `(device_id, timestamp)`; legacy readings without `device_id` use `default`.
- The `0004` migration creates the unique device/timestamp index concurrently so deploys avoid holding a long schema transaction.

## Insights generation

Insights are precomputed in the backend, not generated per request.
- Immediate warm-up from the first live reading when no snapshot is available
- Event-triggered recompute on threshold/severity crossings in either direction or material changes over a rolling 10-minute window
- A reported severity is retained through the 30-minute event cooldown, so transient boundary chatter is ignored while a persistent clear or warning is emitted once the cooldown expires
- If PM2.5 or PM10 changes by its configured material-change threshold from a published particle card, the next reading can replace that card. During the model cooldown, station rules refresh the snapshot without a model call.
- Critical escalations and loss of particulate sensing bypass the event cooldown
- Scheduled refresh after `OPENAI_INSIGHTS_REFRESH_INTERVAL` only when no newer event refresh has reset the age
- Scheduled refreshes skip analysis when no new telemetry has arrived
- Failed scheduled analyses retry no faster than every 30 minutes
- Live readings trigger recompute checks and are used for analysis when newer than durable history
- Delayed or duplicate batch readings do not rewind the event baseline
- Live-triggered recomputes avoid durable reads so realtime dashboards do not wake Neon for insight generation alone
- PMS5003 availability changes refresh insights; unavailable particulate samples are excluded from PM analysis
- Outdoor context is fetched server-side every two hours and cached in memory: Postcodes.io resolves the configured UK postcode, while Open-Meteo supplies current temperature, relative humidity, and modelled CAMS European PM2.5, PM10, and AQI
- Initial failures or missing outdoor components retry every five minutes until a complete temperature, humidity, and particulate snapshot is available
- Weather and air-quality timestamps must be current, and component failures degrade independently so one unavailable feed does not mislabel the other
- Every model run receives the cached outdoor metrics and is prompted to return one short actionable sentence per insight. Temperature, humidity, and air quality share one ventilation decision, while each card owns the details for its metric
- Explicit window-opening advice is vetoed unless outdoor temperature moves the room toward comfort, equivalent outdoor humidity does not move moisture farther from comfort, and complete `good` or `fair` particulate data is not materially worse than indoors
- The same deterministic outdoor guidance applies when the model-call budget is exhausted. If the insight limit is reduced below the default three, higher-priority air-quality and humidity alerts remain ahead of temperature guidance; rules-only insights never recommend ventilation without fresh outdoor context
- OpenAI insight calls are capped per process per UTC day; deterministic threshold insights continue immediately after that budget is exhausted
- Every successful outdoor refresh triggers a safety re-evaluation; source links are attached only when an insight uses outdoor context
- `OUTDOOR_LOCATION` is never returned by an API endpoint or included in browser requests; location and outdoor-data lookups happen only from the backend
- `/api/insights` returns the latest snapshot. `latest_reading_at` is the time of its newest indoor observation in Unix seconds. Older stored snapshots can omit it. `generated_at` is the time of analysis in Unix milliseconds.
- Durable-analysis snapshots are persisted in Postgres and restored on backend restart
- Live-only event snapshots stay in memory until the next durable recompute

## Docker Compose (backend + postgres)

```bash
cd backend
docker compose up --build
```

## Device Simulator (dev)

```bash
go run ./cmd/simulator \
  -url "http://localhost:8080/api/ingest" \
  -api-key dev-ingest-key \
  -interval 2s
```
