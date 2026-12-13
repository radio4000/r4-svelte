# Deployment & CI

## Cloudflare (default)

Cloudflare is configured to deploy automatically:

- pushes to main go to https://radio4000.com
- pull requests (non-draft) get their own, unique URL

Set Workers Builds to run `bun run build`, then `bunx cf deploy --prebuilt` on `main` or `bunx cf workers versions create --prebuilt` on other branches. Append `--dry-run` to either command to check the build locally without uploading.

## Standalone / self-hosted

The standalone build produces a static SPA that works on any web server (nginx, S3, Netlify, GitHub Pages, etc.) with no backend required.

Set `PUBLIC_APP_MODE=standalone` to enable it. This switches the build adapter to `@sveltejs/adapter-static` (SPA mode with `fallback: 404.html`) and disables Supabase auth and remote data fetching.

### GitHub Pages (fork-based)

Fork the repo, then go to Settings → Pages → Source: **GitHub Actions**.

The Pages workflow only runs when `PUBLIC_APP_MODE=standalone` is configured. If it is unset or set to anything else, the workflow jobs are skipped.

Add these Actions variables (Settings → Secrets and variables → Variables):

| Variable                 | Required | Example                                    |
| ------------------------ | -------- | ------------------------------------------ |
| `PUBLIC_APP_MODE`        | yes      | `standalone`                               |
| `PUBLIC_SEED_URLS`       | yes      | `https://cdn.example.com/backup.json`      |
| `PUBLIC_APP_NAME`        | no       | `My Radio`                                 |
| `PUBLIC_APP_SHORT_NAME`  | no       | `MR`                                       |
| `PUBLIC_APP_URL`         | no       | `https://yourname.github.io/r4-sync-tests` |
| `PUBLIC_APP_DESCRIPTION` | no       | `My personal radio`                        |
| `BASE_PATH`              | no       | auto-detected from repo name               |

`BASE_PATH` defaults to `/<repo-name>` automatically. Set it to empty string if deploying to a root domain.

Push to main (or trigger manually via Actions → Deploy to GitHub Pages → Run workflow) to deploy.

### Local build

```sh
git clone https://github.com/radio4000/r4-sync-tests
cd r4-sync-tests
bun install
```

Configure in `.env` — gitignored, never touched by `git pull`:

```sh
PUBLIC_APP_MODE=standalone
PUBLIC_SEED_URLS=/data/backup.json
```

Put data files in `static/data/` (also gitignored):

```sh
mkdir static/data
r4 backup <slug> > static/data/backup.json
```

Build and deploy:

```sh
bun run build
# deploy the build/ folder to any static host
```

### Updating

```sh
git pull && bun run build
```

Your `.env` and `static/data/` are untouched. No conflicts, ever.

### Seed data

`PUBLIC_SEED_URLS` is a comma-separated list of URLs fetched by the browser on load, imported into the local collections and `appState.local_channels`. Relative URLs are resolved from the build output; absolute URLs can be remote.

```sh
PUBLIC_SEED_URLS=/data/backup.json,https://cdn.example.com/other.json
```

Remote URLs require the server to send `Access-Control-Allow-Origin: *`.

Supported formats:

| Extension        | Source           | What's loaded                                          |
| ---------------- | ---------------- | ------------------------------------------------------ |
| `.json`          | `r4 backup`      | channel + all tracks                                   |
| `.txt`           | `r4 download`    | channel metadata + auto-discovers sibling `tracks.m3u` |
| `.m3u` / `.m3u8` | any M3U playlist | tracks (channel name taken from filename)              |

Imports are deduped — each channel is only parsed once. After first load the app works fully offline.

**What's absent in standalone** (no server):

- RSS feeds (`/[slug].rss`)
- `api/track-meta` endpoint
- Server-side embed redirect (handled client-side instead)

## Utility scripts

Run `bun run check` to format and lint the entire code base.
Run `bun run knip` for additional reports on unused code etc.
Run `bun run types` to let Svelte check the project.
Run `bun run test` to run our tests.
Run `bun update -i` to interactively decide which dependencies to update, if any.

## PWA / Offline support

The app is a Progressive Web App with a hand-written service worker, `src/service-worker/index.js`, which SvelteKit builds and registers.

On install it caches the built JS/CSS, fonts, images and the app shell. Pages are network-first, falling back after 5s or when offline to the last good copy from the same build, or the app shell. Channel/track data is not persisted while IDB cache persistence is disabled (see [state.md](state.md)), so remote data still needs network.

The web app manifest is `static/webmanifest.json` (linked in `src/app.html`).

What works offline:

- Full app shell (all routes render)
- Importing local backup files

What requires network:

- Sign in / account actions
- Fetching new remote data
- Media playback (YouTube/SoundCloud streams)

## App updates

Pages are network-first and never precached, so a full page load always runs the latest deploy — the service worker only matters for offline. The update banner (`src/lib/components/app-update-banner.svelte`) therefore keys off the app version, not the service worker: SvelteKit polls `_app/version.json` every 5 minutes (`version` in the `sveltekit()` plugin in `vite.config.ts`, version name = git sha) and `updated.current` flips when the running page is older than the deploy. Long-lived tabs get the banner; fresh page loads never do. When a new service worker installs while the page is already current, it stays `waiting` and activates on its own once the last tab closes — no prompt. The banner's reload button activates a waiting worker (by posting `SKIP_WAITING`) if there is one and falls back to a plain reload after 1.5s.

Build failed or prod is stale? Read the log with `CLOUDFLARE_ACCOUNT_ID=46bcc6e9a78b2e839068c0685143e1a2 cf builds logs get <build-uuid>` (uuid is in the failing check's link on GitHub), and retry with `cf builds create eedbc266-4f69-4a54-b0bc-87d6841a5d0e --commit-hash <sha>` (the main trigger); "timed out while initializing" is Cloudflare's, not the code.
