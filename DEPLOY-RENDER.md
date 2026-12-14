# Deploy Octave ReChord on Render (Free)

This repository includes a `render.yaml` Blueprint for a Free Node.js web service in Render's Singapore region.

## Before deploying

- Use the v0.2.0 source only; this version supports official short previews, not full-track playback.
- Keep `.env`, HAR files, signed URLs, Discord cookies, and credentials out of Git. `.gitignore` excludes `.env` files.
- Generate two separate secrets locally and provide them to Render when the Blueprint prompts for them:
  - `ADDON_SECRET`: 24 random bytes encoded as hex (48 characters).
  - `MEDIA_SECRET`: 32 random bytes encoded as hex (64 characters).

PowerShell commands:

```powershell
node -e "console.log(require('crypto').randomBytes(24).toString('hex'))"
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Do not place the values in `render.yaml` or commit them.

## Deploy

1. Create a **private** GitHub repository and push the contents of this project folder to its root. Include `render.yaml`, `.gitignore`, `package.json`, `server.js`, `octave-client.js`, and `test/`.
2. In Render, choose **New → Blueprint** and connect that GitHub repository.
3. Render reads `render.yaml`. When prompted for `ADDON_SECRET` and `MEDIA_SECRET`, paste the two different values generated above.
4. Review the service. It should be a **Free** web service in **Singapore**, with:
   - Build command: `npm install`
   - Start command: `npm run start:env`
   - Health check: `/health`
5. Apply/create the Blueprint and wait for the first deploy to finish.
6. Copy the service's HTTPS hostname from its Render page, e.g. `https://octave-rechord.onrender.com`.
7. Construct the ReChord add-on base URL by appending `/` and your `ADDON_SECRET`, e.g. `https://octave-rechord.onrender.com/SECRET`. Do not append `/manifest.json` when adding the source.

The service derives absolute media URLs from the forwarded HTTPS request host, so `ADDON_PUBLIC_URL` is intentionally omitted.

## Verify

Replace the hostname and secret in these commands:

```powershell
$base = "https://YOUR-SERVICE.onrender.com/YOUR_ADDON_SECRET"
Invoke-RestMethod "https://YOUR-SERVICE.onrender.com/health"
Invoke-RestMethod "https://YOUR-SERVICE.onrender.com/health?provider=1"
Invoke-RestMethod "$base/manifest.json"
$results = Invoke-RestMethod "$base/search?q=daft%20punk"
$trackId = [string]$results.tracks[0].id
$stream = Invoke-RestMethod "$base/stream/$trackId"
$stream | Format-List *
```

Then add `$base` in ReChord as the custom add-on URL.

## Free-tier behavior

Render Free web services spin down after 15 minutes without inbound requests and take about one minute to wake. The preview cache is in memory, so search again after a restart or wake if a stream lookup says the track is not cached. Free services have ephemeral filesystems and monthly included usage limits. Monitor outbound bandwidth in Render's dashboard because preview audio is proxied through this service.

## Scope and security

This adapter serves provider-returned short MP3 previews. It does not unlock, derive, or proxy Octave's protected full-track FLAC stream. Keep secrets private and rotate them if exposed.
