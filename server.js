import http from 'node:http';
import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { OctaveClient } from './octave-client.js';

const env = process.env;
const host = env.HOST || '0.0.0.0';
const port = Math.max(1, Number(env.PORT || 8080));
const addonSecret = String(env.ADDON_SECRET || '').replace(/^\/+|\/+$/g, '');
const mediaSecret = String(env.MEDIA_SECRET || '');
const mediaTtl = Math.max(60, Number(env.MEDIA_URL_TTL_SECONDS || 900));
const prefix = addonSecret ? `/${addonSecret}` : '';
const publicBase = String(env.ADDON_PUBLIC_URL || '').replace(/\/$/, '');
const client = new OctaveClient(env);
const requestCounts = new Map();

if (mediaSecret.length < 32) {
  console.error('MEDIA_SECRET must be set to at least 32 characters. See .env.example.');
  process.exit(1);
}
if (addonSecret && !/^[A-Za-z0-9_-]{16,128}$/.test(addonSecret)) {
  console.error('ADDON_SECRET must be 16-128 URL-safe characters (letters, digits, _ or -).');
  process.exit(1);
}

const manifest = {
  id: 'dev.rechord.octave',
  name: 'Octave (Preview)',
  version: '0.2.0',
  description: 'Octave catalog search with provider-returned preview playback.',
  resources: ['search', 'stream'],
  allowDownloads: 0,
};

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': Buffer.byteLength(body),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  });
  res.end(body);
}

function rateLimited(req) {
  const ip = req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const current = requestCounts.get(ip);
  if (!current || now - current.startedAt >= 60_000) {
    requestCounts.set(ip, { startedAt: now, count: 1 });
    return false;
  }
  current.count += 1;
  return current.count > 60;
}

function hmac(value) {
  return crypto.createHmac('sha256', mediaSecret).update(value).digest('base64url');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a));
  const right = Buffer.from(String(b));
  return left.length === right.length && crypto.timingSafeEqual(left, right);
}

function getBaseUrl(req) {
  if (publicBase) return publicBase;
  const protocol = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || 'http';
  return `${protocol}://${req.headers.host || `localhost:${port}`}${prefix}`;
}

function makeMediaUrl(req, trackId) {
  const expiry = Math.floor(Date.now() / 1000) + mediaTtl;
  const signature = hmac(`${trackId}.${expiry}`);
  const base = getBaseUrl(req);
  return `${base}/media/${encodeURIComponent(trackId)}?exp=${expiry}&sig=${signature}`;
}

function validMediaSignature(trackId, expiry, signature) {
  if (!/^\d{10,12}$/.test(String(expiry))) return false;
  const expiryNumber = Number(expiry);
  const now = Math.floor(Date.now() / 1000);
  if (expiryNumber < now || expiryNumber > now + mediaTtl + 120) return false;
  return safeEqual(hmac(`${trackId}.${expiryNumber}`), signature || '');
}

async function handle(req, res) {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    sendJson(res, 400, { error: 'Malformed URL path.' });
    return;
  }

  if (req.method === 'GET' && pathname === '/health' && url.searchParams.get('provider') === '1') {
    try {
      const tracks = await client.search('Daft Punk');
      sendJson(res, 200, {
        ok: true,
        service: 'octave-rechord-addon',
        version: '0.2.0',
        providerConnectivity: 'reachable',
        playablePreviews: tracks.length,
      });
    } catch (error) {
      sendJson(res, 502, {
        ok: false,
        service: 'octave-rechord-addon',
        version: '0.2.0',
        providerConnectivity: 'failed',
        error: error.message,
      });
    }
    return;
  }

  if (req.method === 'GET' && pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      service: 'octave-rechord-addon',
      version: '0.2.0',
      providerConnectivity: 'not-checked',
      playbackMode: 'official-preview-only',
      cachedPreviews: client.cacheSize,
    });
    return;
  }

  const manifestPath = `${prefix}/manifest.json`;
  if (req.method === 'GET' && (pathname === manifestPath || (!prefix && pathname === '/'))) {
    sendJson(res, 200, manifest);
    return;
  }

  const mediaPrefix = `${prefix}/media/`;
  if ((req.method === 'GET' || req.method === 'HEAD') && pathname.startsWith(mediaPrefix)) {
    const trackId = pathname.slice(mediaPrefix.length);
    const expiry = url.searchParams.get('exp') || '';
    const signature = url.searchParams.get('sig') || '';
    if (!trackId || !validMediaSignature(trackId, expiry, signature)) {
      sendJson(res, 403, { error: 'Invalid or expired media URL.' });
      return;
    }
    try {
      const upstream = await client.openPreview(trackId, req.headers.range, req.method);
      if (!upstream.ok) {
        if (!res.headersSent) sendJson(res, upstream.status, { error: `Octave preview request failed (HTTP ${upstream.status}).` });
        else res.destroy();
        return;
      }
      const headers = {
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
      };
      for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
        const value = upstream.headers.get(name);
        if (value) headers[name] = value;
      }
      res.writeHead(upstream.status, headers);
      if (req.method === 'HEAD' || !upstream.body) {
        res.end();
      } else {
        Readable.fromWeb(upstream.body).on('error', () => res.destroy()).pipe(res);
      }
    } catch (error) {
      console.warn('[octave] Preview proxy failed:', error.message);
      if (!res.headersSent) sendJson(res, 502, { error: error.message });
      else res.destroy();
    }
    return;
  }

  if (pathname.startsWith(`${prefix}/`) && req.method === 'GET' && rateLimited(req)) {
    sendJson(res, 429, { error: 'Too many requests. Please slow down.' });
    return;
  }

  if (req.method === 'GET' && pathname === `${prefix}/search`) {
    const query = (url.searchParams.get('q') || '').trim();
    if (!query) {
      sendJson(res, 400, { error: 'Missing q search parameter.' });
      return;
    }
    if (query.length > 200) {
      sendJson(res, 400, { error: 'Search query is too long (max 200 characters).' });
      return;
    }
    try {
      const tracks = await client.search(query);
      sendJson(res, 200, { tracks });
    } catch (error) {
      console.warn('[octave] Search failed:', error.message);
      sendJson(res, 502, { error: error.message });
    }
    return;
  }

  const streamMatch = pathname.match(new RegExp(`^${escapeRegex(prefix)}/stream/([^/]+)$`));
  if (req.method === 'GET' && streamMatch) {
    const trackId = streamMatch[1];
    try {
      // This returns only a provider-issued preview URL cached by the preceding search.
      client.getPreviewUrl(trackId);
      sendJson(res, 200, {
        url: makeMediaUrl(req, trackId),
        format: 'mp3',
        codec: 'mp3',
        container: 'mpeg',
        audioQuality: 'PREVIEW',
        quality: 'Octave · Preview MP3',
        encrypted: false,
      });
    } catch (error) {
      sendJson(res, 404, { error: error.message });
    }
    return;
  }

  sendJson(res, 404, { error: 'Not found.' });
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const server = http.createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error('[addon] Unhandled request error:', error.message);
    if (!res.headersSent) sendJson(res, 500, { error: 'Internal adapter error.' });
    else res.destroy();
  });
});

server.listen(port, host, () => {
  console.log(`Octave ReChord add-on listening on http://${host}:${port}`);
  const base = publicBase || `http://localhost:${port}${prefix}`;
  console.log(`Manifest: ${base}/manifest.json`);
  console.log('Playback mode: official 30-second previews only.');
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => server.close(() => process.exit(0)));
}
