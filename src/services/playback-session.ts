import type { PlaybackResult } from '../types/source-adapter';

export type MediaPlayback = Exclude<PlaybackResult, { kind: 'web-page' }>;
const entries = new Map<string, { expires: number; playback: MediaPlayback }>();
let sequence = 0;

// Keep signed URLs, playback headers and quality alternatives out of Expo Router
// query strings. The player keeps its own reference after the screen mounts.
export function rememberPlayback(playback: MediaPlayback) {
  const key = Date.now().toString(36) + '-' + (++sequence).toString(36);
  for (const [id, entry] of entries) {
    if (entry.expires <= Date.now() || entries.size >= 8) entries.delete(id);
  }
  entries.set(key, { expires: Date.now() + 90000, playback });
  return key;
}

export function playbackForRoute(id: string) {
  const entry = entries.get(id);
  return entry && entry.expires > Date.now() ? entry.playback : undefined;
}

export function releasePlayback(id: string) {
  entries.delete(id);
}
