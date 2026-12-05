# Fly.io Deployment

These templates keep the live dashboard reliable while still using small
Machines and lazy database access:

- one Machine per app; this is the effective scale-out cap
- `shared-cpu-1x` with `256mb` memory
- API stays running (`auto_stop_machines = "off"`, `min_machines_running = 1`) to receive device readings and retain the in-memory live buffer
- dashboard stops when idle (`auto_stop_machines = "stop"`, `min_machines_running = 0`) and starts on request (`auto_start_machines = true`)
- deploys use `--ha=false` so Fly does not add spare Machines
- lazy backend database connection so live/status cold starts do not wake Neon
- dashboard same-origin proxy so `READ_API_KEY` is not built into browser JavaScript

Fly does not use a `max_machines_running` setting in these app configs. The
Machine count is the cap, so keep it at `1` and verify it after deploys.

## Automatic dashboard releases

The CI workflow deploys `dashboard-v2` to `envirostation-dashboard` after all checks pass on the current `main` commit. Pull requests run the checks. To retry a release, rerun the failed deployment job or use **Run workflow** on `main`.

Set the repository Actions secret `FLY_API_TOKEN` to an app-scoped deploy token. With authenticated Fly and GitHub CLIs, create or rotate it directly:

```bash
flyctl tokens create deploy --app envirostation-dashboard --name github-actions-dashboard --expiry 8760h |
  gh secret set FLY_API_TOKEN --repo wiigg/enviro-station
```

This token expires after one year. CI runs from a clean checkout and reuses the dashboard's active Fly configuration and runtime secrets. Each deployed image is tagged with its Git commit SHA.

## Files

- `backend.fly.toml`: backend API template
- `dashboard.fly.toml`: dashboard + Nginx reverse proxy template

Copy them to the ignored runtime locations before editing app names:

```bash
cp deploy/fly/backend.fly.toml backend/fly.toml
cp deploy/fly/dashboard.fly.toml dashboard-v2/fly.toml
```

## Backend

Set secrets on the API app:

```bash
fly secrets set -a your-envirostation-api \
  INGEST_API_KEY='replace-me' \
  READ_API_KEY='replace-me' \
  DATABASE_URL='postgres://...'
```

Deploy and force a single Machine:

```bash
cd backend
fly deploy -a your-envirostation-api --config fly.toml --remote-only --ha=false
fly scale count 1 -a your-envirostation-api --max-per-region 1 --yes
fly scale show -a your-envirostation-api
cd ..
```

## Dashboard

Nginx requires a viewer login for the whole dashboard, including `/api/*` and
the live stream. Generate the password file outside the repository. This example
creates or updates the `viewer` account and prompts for its password.

```bash
mkdir -p -m 700 "$HOME/.config/enviro-station"
viewer_file="$HOME/.config/enviro-station/dashboard.htpasswd"
touch "$viewer_file"
htpasswd -B -C 10 "$viewer_file" viewer
base64 < "$viewer_file" | tr -d '\n' | fly secrets set -a your-envirostation-dashboard --stage DASHBOARD_HTPASSWD=-
```

Fly mounts the decoded file at `/etc/nginx/.htpasswd`. GitHub Actions requests
this mount on each deployment. For manual deploys, include the template's
`[[files]]` block in your local `dashboard-v2/fly.toml`.

Set the same nonempty `READ_API_KEY` on both the API and dashboard apps. Nginx
supplies it when proxying reads. Leave `VITE_READ_API_KEY` empty for production
builds. The Pi uses its separate `INGEST_API_KEY` directly against the API.
An open SSE stream keeps the dashboard Machine active. After an idle stop, the
first visit waits for the dashboard Machine to start. The API continues receiving
sensor readings while the dashboard is stopped.

```bash
fly secrets set -a your-envirostation-dashboard READ_API_KEY='replace-me'
cd dashboard-v2
fly deploy -a your-envirostation-dashboard --config fly.toml --remote-only --ha=false
fly scale count 1 -a your-envirostation-dashboard --max-per-region 1 --yes
fly scale show -a your-envirostation-dashboard
cd ..
```

To change a viewer's password or add another viewer, run `htpasswd -B -C 10 "$viewer_file" username` with the account name. To revoke one, run `htpasswd -D "$viewer_file" username`. Upload the full file again with the same `base64` pipeline, omitting `--stage` to apply the change immediately.

After deployment, open the dashboard in a private browser window. Signing in
should load readings and live updates. Anonymous requests to `/api/readings`
should return HTTP 401 on both the dashboard and API hostnames.

## Device Settings

For fresh live readings without keeping Neon active, keep:

```dotenv
DEVICE_LIVE_REQUIRE_SUBSCRIBER=false
DEVICE_LIVE_INTERVAL_SECONDS=30
DEVICE_DURABLE_INTERVAL_SECONDS=60
DEVICE_FLUSH_INTERVAL_SECONDS=1800
```

Live posts only update the backend's in-memory stream. Durable samples are queued
locally once per minute and uploaded to Postgres in 30-minute batches, allowing
Neon compute to return to idle between writes.
