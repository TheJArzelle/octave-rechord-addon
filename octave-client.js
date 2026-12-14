const DEFAULT_HEADERS = {
  accept: 'application/json, */*;q=0.8',
  'user-agent': 'Octave-ReChord-Addon/0.2.0',
};

function firstDefined(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '');
}

function textValue(value) {
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join(', ');
  if (value && typeof value === 'object') {
    return textValue(firstDefined(value.name, value.title, value.artistName, value.label));
  }
  return '';
}

function secondsValue(track) {
  const raw = firstDefined(track.duration, track.durationSeconds, track.duration_seconds,
    track.length, track.durationMs, track.duration_ms);
  if (raw === undefined) return undefined;
  if (typeof raw === 'string' && raw.includes(':')) {
    const parts = raw.split(':').map(Number);
    if (parts.some((part) => !Number.isFinite(part))) return undefined;
    return parts.reduce((total, part) => total * 60 + part, 0);
  }
  const number = Number(raw);
  if (!Number.isFinite(number) || number < 0) return undefined;
  return number > 10000 ? Math.round(number / 1000) : number;
}

function artworkValue(track) {
  const album = track.album && typeof track.album === 'object' ? track.album : {};
  const raw = firstDefined(
    track.artworkURL, track.artworkUrl, track.artwork_url, track.coverURL,
    track.coverUrl, track.cover, track.imageUrl, track.image, track.thumbnail,
    album.cover_xl, album.cover_big, album.cover_medium, album.cover_small,
    album.artworkURL, album.artworkUrl, album.coverURL, album.coverUrl,
    album.cover, album.image, album.imageUrl,
  );
  if (typeof raw === 'string') return raw;
  if (Array.isArray(raw)) return textValue(raw[0]);
  if (raw && typeof raw === 'object') {
    return textValue(firstDefined(raw.url, raw.src, raw.href, raw.large, raw.medium, raw.small));
  }
  return '';
}

function previewUrlValue(track) {
  const raw = firstDefined(track.previewUrl, track.previewURL, track.preview_url,
    typeof track.preview === 'string' ? track.preview : undefined, track.preview?.url);
  if (typeof raw !== 'string' || !raw) return '';
  try {
    const url = new URL(raw);
    if (url.protocol !== 'https:' || !(url.hostname === 'dzcdn.net' || url.hostname.endsWith('.dzcdn.net'))) {
      return '';
    }
    return url.toString();
  } catch {
    return '';
  }
}

function previewExpiry(url, fallbackTtlSeconds) {
  const now = Date.now();
  try {
    const parsed = new URL(url);
    const hdnea = parsed.searchParams.get('hdnea') || '';
    const match = hdnea.match(/(?:^|~)exp=(\d{9,12})(?:~|$)/);
    if (match) {
      const expiry = Number(match[1]) * 1000;
      if (Number.isFinite(expiry) && expiry > now) return Math.max(now, expiry - 60_000);
    }
  } catch {
    // Use a conservative in-memory cache TTL if the CDN URL has no readable expiry.
  }
  return now + fallbackTtlSeconds * 1000;
}

export function normalizeTrack(track) {
  if (!track || typeof track !== 'object') return null;

  const id = firstDefined(track.id, track.trackId, track.track_id, track.uuid, track.uid);
  const title = textValue(firstDefined(track.title, track.name, track.trackTitle, track.track_title));
  if (id === undefined || !title) return null;

  const artist = textValue(firstDefined(track.artist, track.artists, track.artistName,
    track.artist_name, track.primaryArtist));
  const album = textValue(firstDefined(track.albumTitle, track.album_title,
    typeof track.album === 'string' ? track.album : undefined,
    track.album?.title, track.album?.name));
  const artworkURL = artworkValue(track);
  const duration = secondsValue(track);
  const previewUrl = previewUrlValue(track);

  return {
    id: String(id),
    title,
    ...(artist ? { artist } : {}),
    ...(album ? { album } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(artworkURL ? { artworkURL } : {}),
    format: 'mp3',
    audioQuality: 'PREVIEW',
    previewAvailable: Boolean(previewUrl),
    ...(previewUrl ? { previewUrl } : {}),
  };
}

export function extractTrackList(payload) {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return null;
  const candidates = [
    payload.tracks,
    payload.results,
    payload.items,
    payload.songs,
    payload.data?.tracks,
    payload.data?.results,
    payload.data?.items,
    payload.data?.songs,
    payload.data,
    payload.result?.tracks,
    payload.result?.items,
  ];
  return candidates.find(Array.isArray) ?? null;
}

function parseJsonSafely(text) {
  try { return JSON.parse(text); } catch { return null; }
}

export class OctaveClient {
  constructor(env = process.env, fetchImpl = fetch) {
    this.fetch = fetchImpl;
    this.musicBase = (env.OCTAVE_MUSIC_BASE || 'https://music.octavestreaming.com').replace(/\/$/, '');
    this.searchPath = env.OCTAVE_SEARCH_PATH || '/api/search';
    this.searchParam = env.OCTAVE_SEARCH_PARAM || 'q';
    this.timeoutMs = Math.max(1000, Number(env.OCTAVE_REQUEST_TIMEOUT_MS || 15000));
    this.previewCacheTtlSeconds = Math.max(60, Number(env.OCTAVE_PREVIEW_CACHE_TTL_SECONDS || 1800));
    this.maxResults = Math.min(100, Math.max(1, Number(env.OCTAVE_MAX_RESULTS || 40)));
    this.debug = env.OCTAVE_DEBUG === '1';
    this.previewCache = new Map();
  }

  headers(extra = {}) {
    return {
      ...DEFAULT_HEADERS,
      origin: this.musicBase,
      referer: `${this.musicBase}/`,
      ...extra,
    };
  }

  async fetchJson(url, label = 'Octave search') {
    const response = await this.fetch(url, {
      method: 'GET',
      headers: this.headers(),
      signal: AbortSignal.timeout(this.timeoutMs),
      redirect: 'follow',
    });
    const body = await response.text();
    const parsed = parseJsonSafely(body);
    if (!response.ok) {
      throw new Error(`${label} failed with HTTP ${response.status}`);
    }
    if (parsed === null) throw new Error(`${label} returned non-JSON data`);
    return parsed;
  }

  rememberPreview(trackId, previewUrl) {
    const expiresAt = previewExpiry(previewUrl, this.previewCacheTtlSeconds);
    this.previewCache.delete(String(trackId));
    this.previewCache.set(String(trackId), { url: previewUrl, expiresAt });
    while (this.previewCache.size > 2000) {
      this.previewCache.delete(this.previewCache.keys().next().value);
    }
  }

  async search(query) {
    const url = new URL(this.searchPath, `${this.musicBase}/`);
    url.searchParams.set(this.searchParam, query);
    const payload = await this.fetchJson(url);
    const rawTracks = extractTrackList(payload);
    if (!rawTracks) {
      if (this.debug) {
        const keys = payload && typeof payload === 'object' ? Object.keys(payload) : [];
        console.warn('[octave] Unrecognized search response keys:', keys.join(', '));
      }
      throw new Error('Octave search response did not contain a tracks array.');
    }

    const playable = [];
    for (const raw of rawTracks) {
      const normalized = normalizeTrack(raw);
      if (!normalized?.previewUrl) continue;
      this.rememberPreview(normalized.id, normalized.previewUrl);
      const { previewUrl, ...publicTrack } = normalized;
      playable.push(publicTrack);
      if (playable.length >= this.maxResults) break;
    }
    return playable;
  }

  getPreviewUrl(trackId) {
    const key = String(trackId);
    const item = this.previewCache.get(key);
    if (!item) {
      throw new Error('Preview URL is not cached. Search for this track again to refresh it.');
    }
    if (item.expiresAt <= Date.now() + 10_000) {
      this.previewCache.delete(key);
      throw new Error('Preview URL expired. Search for this track again to refresh it.');
    }
    // Refresh LRU order without extending the upstream URL expiry.
    this.previewCache.delete(key);
    this.previewCache.set(key, item);
    return item.url;
  }

  async openPreview(trackId, rangeHeader, method = 'GET') {
    const url = this.getPreviewUrl(trackId);
    const headers = { accept: 'audio/mpeg, audio/*;q=0.9, */*;q=0.5' };
    if (rangeHeader) headers.range = rangeHeader;
    return this.fetch(url, {
      method,
      headers,
      redirect: 'follow',
    });
  }

  get cacheSize() {
    return this.previewCache.size;
  }
}
