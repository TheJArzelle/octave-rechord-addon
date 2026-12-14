# Octave → ReChord add-on (v0.2.0)

A small Node.js HTTP add-on that exposes Octave search results to ReChord and plays the Deezer-hosted MP3 preview URLs returned by Octave's public search response.

> **Playback scope:** this version supports official previews only. It does not claim to provide full-track playback or lossless FLAC. The supplied HAR shows the web player requesting `/audio/lossless` with short-lived signed query parameters and Range support, but it does not document how to generate those signatures. The adapter does not reuse captured signatures or attempt to reproduce an undocumented authorization/signing mechanism.

## Verified against the supplied evidence

- `GET https://music.octavestreaming.com/api/search?q=...` returned HTTP 200 and a JSON `tracks` array containing nested `artist` and `album` objects, `duration`, and `previewUrl` fields in the user's PowerShell test.
- The supplied HAR records successful `GET /audio/lossless` requests to `api.octavestreaming.com` with HTTP 206, `Content-Type: audio/flac`, `Accept-Ranges: bytes`, and query keys `track`, `t`, `a`, `d`, `x`, `k`.
- The HAR's audio requests use `Range: bytes=0-1`; it therefore confirms range support and an FLAC response, but not a complete uninterrupted playback session.
- The HAR does not establish the signing algorithm, required source for each query value, or whether the same signing flow is available to third-party clients.

## Features

- `GET /{secret}/manifest.json` — ReChord-compatible manifest.
- `GET /{secret}/search?q=...` — searches Octave and returns only tracks with an official preview URL.
- `GET /{secret}/stream/{trackId}` — returns a short-lived adapter URL for the cached preview.
- `GET|HEAD /{secret}/media/{trackId}?exp=...&sig=...` — proxies the provider-issued preview and forwards HTTP Range requests.
- `GET /health` — local adapter health.
- `GET /health?provider=1` — live public-search connectivity check.

Preview URLs are retained in memory after a search so ReChord can resolve the selected track. If the server restarts or the preview expires, search for the track again.

## Requirements

- Node.js 20.6 or newer (Node.js 22 LTS recommended).
- Windows, Linux, or Docker.
- For ReChord on another device, a LAN address or public HTTPS deployment reachable from the phone.

## Windows quick start

1. Extract the ZIP.
2. Open PowerShell in the extracted `octave-rechord-addon` folder.
3. Create `.env`:

   ```powershell
   Copy-Item .env.example .env
   ```

4. Generate an add-on URL secret:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
   ```

5. Generate a separate media signing secret:

   ```powershell
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```

6. Edit `.env` and set `ADDON_SECRET` and `MEDIA_SECRET`. For local-only tests set `ADDON_PUBLIC_URL` to `http://localhost:8080/YOUR_ADDON_SECRET`. For LAN or hosting deployment, use the corresponding reachable URL.
7. Install and test:

   ```powershell
   npm.cmd install
   npm.cmd test
   ```

   The project has no runtime npm dependencies, but this step verifies npm and runs the test script.
8. Start the adapter:

   ```powershell
   npm.cmd start
   ```

If PowerShell blocks `npm.ps1`, use `npm.cmd` as shown or run the commands from Command Prompt.

## Local checks

Open a second PowerShell window:

```powershell
Invoke-RestMethod http://localhost:8080/health
Invoke-RestMethod http://localhost:8080/health?provider=1
Invoke-RestMethod "http://localhost:8080/YOUR_ADDON_SECRET/manifest.json"
Invoke-RestMethod "http://localhost:8080/YOUR_ADDON_SECRET/search?q=daft%20punk"
```

The health provider check performs a fresh search and counts results with playable previews. It does not test full-track streaming.

## Add to ReChord

1. Keep the adapter running.
2. Make it reachable from your Android phone. For LAN testing, use your PC's LAN IPv4 address, e.g. `http://192.168.1.100:8080/SECRET`. Android or ReChord may require HTTPS rather than cleartext HTTP; if so, use a TLS reverse proxy or public HTTPS host.
3. In ReChord, open **Settings → Sources → Add custom add-on**.
4. Enter the adapter base URL without `/manifest.json`, for example `https://music.example.com/SECRET`.
5. Test/save the source, search for a track, and start playback.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `ADDON_PUBLIC_URL` | — | Externally reachable base URL, including secret path |
| `ADDON_SECRET` | — | 16–128 character URL-safe path secret |
| `MEDIA_SECRET` | — | Separate local URL signing secret (minimum 32 chars) |
| `MEDIA_URL_TTL_SECONDS` | `900` | Lifetime of adapter media URLs |
| `PORT` | `8080` | HTTP listen port |
| `HOST` | `0.0.0.0` | Listen interface |
| `OCTAVE_MUSIC_BASE` | `https://music.octavestreaming.com` | Octave search host |
| `OCTAVE_SEARCH_PATH` | `/api/search` | Search path verified by the user's request |
| `OCTAVE_SEARCH_PARAM` | `q` | Search parameter name |
| `OCTAVE_MAX_RESULTS` | `40` | Maximum returned playable preview results |
| `OCTAVE_PREVIEW_CACHE_TTL_SECONDS` | `1800` | Fallback cache TTL where CDN expiry is not provided |
| `OCTAVE_REQUEST_TIMEOUT_MS` | `15000` | Search timeout |
| `OCTAVE_DEBUG` | `0` | Reserved sanitized debug switch |

## Limitations

- Only tracks with a valid HTTPS preview URL on a `*.dzcdn.net` host are returned.
- The provider preview is a short sample, not a full track.
- Preview URL mappings are in-memory and must be refreshed by searching again after server restart or expiry.
- The HAR confirms the web player's lossless endpoint responds with FLAC and byte-range support, but not how its signed query string is generated. Full-track audio remains unimplemented until Octave publishes or documents an authorized third-party playback interface.
- Don't publish `.env`, signed preview URLs, cookies, Discord credentials, or HAR files containing session material.

## Project files

- `server.js` — ReChord-compatible HTTP endpoints and preview proxy.
- `octave-client.js` — verified search response parsing and preview URL cache.
- `test/octave-client.test.js` — tests for Octave metadata, search, preview resolution, and Range forwarding.
- `.env.example` — configuration template.
- `Dockerfile` — minimal Node.js container.
