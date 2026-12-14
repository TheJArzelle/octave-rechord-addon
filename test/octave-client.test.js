import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeTrack, extractTrackList, OctaveClient } from '../octave-client.js';

const preview = 'https://cdnt-preview.dzcdn.net/api/test.mp3?hdnea=exp=1893456000~acl=/api/test.mp3*~hmac=redacted';

const octaveTrack = {
  id: '3135562',
  title: 'Voyager',
  artist: { id: '27', name: 'Daft Punk' },
  album: {
    id: '302127',
    title: 'Discovery',
    cover_small: 'https://cdn.example/56.jpg',
    cover_medium: 'https://cdn.example/250.jpg',
    cover_big: 'https://cdn.example/500.jpg',
    cover_xl: 'https://cdn.example/1000.jpg',
  },
  duration: 227,
  previewUrl: preview,
  explicit: false,
};

test('normalizes Octave nested artist, album artwork and preview metadata', () => {
  assert.deepEqual(normalizeTrack(octaveTrack), {
    id: '3135562',
    title: 'Voyager',
    artist: 'Daft Punk',
    album: 'Discovery',
    duration: 227,
    artworkURL: 'https://cdn.example/1000.jpg',
    format: 'mp3',
    audioQuality: 'PREVIEW',
    previewAvailable: true,
    previewUrl: preview,
  });
});

test('rejects non-HTTPS or non-DZCDN preview URLs', () => {
  assert.equal(normalizeTrack({ ...octaveTrack, previewUrl: 'http://example.com/audio.mp3' }).previewAvailable, false);
  assert.equal(normalizeTrack({ ...octaveTrack, previewUrl: 'https://example.com/audio.mp3' }).previewAvailable, false);
});

test('extracts top-level and nested track arrays', () => {
  assert.deepEqual(extractTrackList([{ id: 1 }]), [{ id: 1 }]);
  assert.deepEqual(extractTrackList({ tracks: [{ id: 2 }] }), [{ id: 2 }]);
  assert.deepEqual(extractTrackList({ data: { tracks: [{ id: 3 }] } }), [{ id: 3 }]);
  assert.equal(extractTrackList({ message: 'not a track list' }), null);
});

test('search uses the verified q parameter and caches official previews', async () => {
  let requestedUrl;
  const mockFetch = async (url) => {
    requestedUrl = new URL(url);
    return new Response(JSON.stringify({ tracks: [octaveTrack] }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  const client = new OctaveClient({
    OCTAVE_MUSIC_BASE: 'https://music.octavestreaming.com',
    OCTAVE_SEARCH_PATH: '/api/search',
    OCTAVE_SEARCH_PARAM: 'q',
  }, mockFetch);
  const tracks = await client.search('Daft Punk');

  assert.equal(requestedUrl.pathname, '/api/search');
  assert.equal(requestedUrl.searchParams.get('q'), 'Daft Punk');
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].id, '3135562');
  assert.equal('previewUrl' in tracks[0], false);
  assert.equal(client.getPreviewUrl('3135562'), preview);
});

test('search omits tracks without an official preview URL', async () => {
  const mockFetch = async () => new Response(JSON.stringify({
    tracks: [{ ...octaveTrack, previewUrl: '' }],
  }), { status: 200, headers: { 'content-type': 'application/json' } });
  const client = new OctaveClient({}, mockFetch);
  assert.deepEqual(await client.search('no preview'), []);
});

test('openPreview forwards HTTP Range to the cached preview URL', async () => {
  let seenUrl;
  let seenRange;
  const mockFetch = async (url, init) => {
    if (new URL(String(url)).pathname === '/api/search') {
      return new Response(JSON.stringify({ tracks: [octaveTrack] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    seenUrl = String(url);
    seenRange = init.headers.range;
    return new Response(new Uint8Array([1, 2]), { status: 206 });
  };
  const client = new OctaveClient({}, mockFetch);
  await client.search('Daft Punk');
  const result = await client.openPreview('3135562', 'bytes=0-1');
  assert.equal(seenUrl, preview);
  assert.equal(seenRange, 'bytes=0-1');
  assert.equal(result.status, 206);
});

test('requires a fresh search before resolving a preview', () => {
  const client = new OctaveClient({}, async () => new Response('{}'));
  assert.throws(() => client.getPreviewUrl('missing'), /Search for this track again/);
});
