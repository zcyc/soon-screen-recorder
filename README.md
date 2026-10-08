# SOON

SOON is a browser screen recorder. The Nuxt 4 + Nuxt UI frontend is deployed to Vercel. A Nitro API Worker on Cloudflare uses D1 for video metadata and account credentials, and R2 for video files. Create the first administrator through Wrangler; public registration is disabled by default and can be managed from `/admin/accounts`.

## Local development

1. Install Node.js 22 or newer and run `npm install`.
2. Copy `.env.example` to `.env`; `NUXT_PUBLIC_API_BASE` defaults to the local API.
3. Create the D1 database and R2 bucket below. Copy `apps/api/.dev.vars.example` to `apps/api/.dev.vars` and configure the session secret and R2 credentials.
4. Apply the local D1 schema with `npm run db:migrate:local`, then create its first administrator with `npm --prefix apps/api run admin:create -- --local`.
5. Run `npm run dev:api` and `npm run dev` in separate terminals. Nuxt listens on port 3000 and Nitro on port 8787.

Use a random `AUTH_SESSION_SECRET` of at least 32 bytes. Account passwords must be at least 12 characters; the API stores salted PBKDF2 hashes in D1, never plaintext passwords. Keep the session secret in `apps/api/.dev.vars` locally and as a Cloudflare Worker secret in deployment. Never put it in Nuxt `NUXT_PUBLIC_*` variables.

Screen capture requires HTTPS except on localhost.

## Cloudflare API setup

From `apps/api`, create the resources:

```sh
npx wrangler d1 create soon
npx wrangler r2 bucket create soon-videos
```

Put the D1 ID returned by Wrangler in `apps/api/wrangler.jsonc`. Set `R2_ACCOUNT_ID`, `R2_BUCKET_NAME`, and `CORS_ORIGINS` there. Replace the Vercel origin with the exact site origin, without a trailing slash.

Set the session and R2 credentials as Worker secrets, then apply the D1 migrations and R2 CORS policy:

```sh
npx wrangler secret put AUTH_SESSION_SECRET
npx wrangler secret put R2_ACCESS_KEY_ID
npx wrangler secret put R2_SECRET_ACCESS_KEY
npx wrangler d1 migrations apply soon --remote
npm run admin:create -- --remote
npx wrangler r2 bucket cors set soon-videos --file r2-cors.json
npm run deploy
```

The `admin:create` command securely prompts for the first account and password without echoing the password, hashes it locally, and writes the account to D1 through Wrangler. It only creates an account when the `users` table is empty; use `/admin/accounts` for later account management. Remove the old fixed-login secrets from existing deployments (`npx wrangler secret delete AUTH_ACCOUNT` and `npx wrangler secret delete AUTH_PASSWORD`) after deploying this version. Sign-in and registration are available at `/sign-in` and `/sign-up`; public registration starts disabled and administrators can change it from `/admin/accounts`.

The R2 key is used only by the Worker to sign temporary upload and playback URLs. The browser never receives it. Update the origins in `r2-cors.json` before applying it; multipart uploads read each R2 part's `ETag`, so keep `ETag` in `exposeHeaders`. The API also checks the frontend origin against `CORS_ORIGINS`.

## Vercel frontend

Create a Vercel project from the repository root and use `npm run build`. Set these environment variables for Preview and Production:

```env
NUXT_PUBLIC_API_BASE=https://YOUR_API_WORKER.workers.dev
NUXT_PUBLIC_RECORDING_MAX_DURATION_SECONDS=120
```

The frontend sends login credentials to the API Worker, which returns a signed 12-hour session token. The browser stores that bearer token locally. The API checks the account's active state and role in D1 on authenticated requests. Changing `AUTH_SESSION_SECRET` invalidates all existing sessions.

## Existing video data

Migration `0003_configured_account_auth.sql` adds login throttling; `0004_database_accounts.sql` adds D1 accounts and settings. Existing video owner IDs are left unchanged. Videos owned by the former fixed `configured-account` principal are not automatically reassigned to the first administrator, so they remain stored in D1/R2 but do not appear in a newly created account's library.

## Browser support

The app builds for ES2020 and Safari 15. Screen recording requires a secure context and browser support for `getDisplayMedia`; camera and microphone access use `getUserMedia`. The recorder checks these APIs and `MediaRecorder.isTypeSupported`, chooses a supported WebM or MP4 format, and reports when the selected browser cannot capture. System audio and microphone audio are mixed into one recording track. Screen sharing and system-audio availability vary by browser and operating system. Camera overlays use canvas composition; background tabs may reduce the frame rate because browsers throttle timers. Local video uploads support files up to 5 GB; files larger than 64 MiB upload to R2 in multipart chunks.

## Recording, sharing and customer invitations

- `/record` supports screen capture, camera-only capture and a camera overlay, with optional microphone/system audio, pause/resume, local preview/download and upload. Keep the recording tab open. Speech recognition, subtitle UI and SRT/VTT exports have been removed.
- In **My Videos → Share links** (also available on an owner's video page), create independent secret links with optional start time, expiry and maximum opens. Local date/time inputs are converted to UTC before saving. Link tokens are stored as SHA-256 hashes and are only shown at creation. Each click on **Open video** consumes one open; previews/crawlers do not consume opens. Playback range requests and downloads reuse the resulting session for up to one hour, capped by the link's expiry. Revocation ends further playback/download requests. A lost open response or a page refresh followed by another open consumes another open.
- Restricted links work for private videos without authentication. **Public videos still have a public `/share/:videoId` URL**; make a video private if it must only be accessible through restricted links. Existing downloaded/buffered media cannot be recalled.
- `/invitations` lets a signed-in owner create or revoke a one-time customer recording request (default expiry: 7 days). `/invite/:token` allows a customer to record, preview and submit without signing in. Opening an invitation does not consume it; only a successful submission does. Concurrent submissions cannot create two recordings. Retrying the same submitted file returns the original receipt.
- Guest upload requests use `X-Recording-Token` and can only address that invitation's staging prefix. On submission the Worker streams copies to owner-only R2 keys and saves a private video in the owner's library. Outstanding guest upload URLs cannot overwrite the submitted recording. Abandoned staging objects under `invitations/` and copies from uncertain database outcomes need storage reconciliation; successful submissions clean up staging objects.

### Upgrade

Apply `0005_shares_and_invitations.sql` before deploying the updated API/frontend. This migration adds share links, playback grants and recording invitations, and **drops `videos.subtitle_file_id`**. The subtitle field is also removed from API responses. Existing video rows and R2 video files are preserved. The migration does not delete former subtitle objects from R2. No remote migration or deployment is performed by the test commands below.

### Verification

Use Node.js 24 (the tests use `node:sqlite`), then run:

```sh
npm test
npm run typecheck
npm run build
npm run build:api
```

The tests execute API handlers against an in-memory SQLite database and an R2 fixture, including all migrations, concurrent link opens, concurrent invitations, ownership, expiry/revocation, byte ranges and recorder lifecycle/audio composition with mocked media devices. They do not contact Cloudflare or exercise physical devices.

For an isolated UI preview, run `node tests/preview-api.mjs` and `NUXT_PUBLIC_API_BASE=http://localhost:8790 npm run dev -- --host 127.0.0.1 --port 3010` in separate terminals, then open `http://127.0.0.1:3010`. The preview API uses disposable in-memory fixtures and accepts any test sign-in; never deploy it. Real camera/screen permissions, browser codecs and R2 multipart uploads should also be checked in a configured HTTPS staging environment.
