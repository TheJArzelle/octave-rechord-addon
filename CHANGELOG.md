# Changelog

## 0.2.0 — 2026-12-14

- Replaced the undocumented playback-token assumption with the publicly verified `/api/search?q=` route.
- Parsed Octave's nested artist and album metadata and `cover_*` artwork fields.
- Added support for provider-issued Deezer preview URLs returned by search.
- Added in-memory preview URL caching with expiry handling and a strict HTTPS `*.dzcdn.net` host allowlist.
- Added local signed media URLs and an audio proxy that forwards HTTP Range requests.
- Updated the health check to test public search instead of the unverified token endpoint.
- Removed the misleading lossless/320/128 quality selector. v0.2.0 is clearly marked preview-only.
- Kept full-track FLAC resolution out of scope until Octave documents an authorized signing/playback interface.
