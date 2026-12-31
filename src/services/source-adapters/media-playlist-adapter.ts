import type { MovieItem, MovieQuery, MovieSourceAdapter } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { isHlsManifest, readMediaPlaylist, type MediaPlaylist } from '../media-playlist';
import { playlistHeaders } from '../playlist-headers';
import { requestSubscription, subscriptionUserAgent } from '../subscription-http';

const supported = { status: 'supported', reason: null } as const;
const remotePlaylists = new Map<string, Promise<MediaPlaylist>>();

function sourceOptions(source: MovieSourceRecord) {
  const config = JSON.parse(source.raw_json) as { playlist?: MediaPlaylist; playlistHeaders?: unknown };
  return { playlist: config.playlist, headers: playlistHeaders(config.playlistHeaders) };
}

async function loadRemotePlaylist(address: string, name: string, headers: Record<string, string>) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const { bytes, origin } = await requestSubscription(new URL(address), {
      'User-Agent': subscriptionUserAgent, ...headers,
    }, controller.signal, 5 * 1024 * 1024);
    const text = new TextDecoder().decode(bytes).trim();
    if (isHlsManifest(text)) return { name, live: true, entries: [{ title: name, group: '直播', url: origin }] };
    const playlist = readMediaPlaylist(text, origin);
    if (!playlist?.entries.length) throw new Error('列表没有可用的 HTTP 视频地址。');
    return playlist;
  } finally {
    clearTimeout(timer);
  }
}

function loadPlaylist(source: MovieSourceRecord): Promise<MediaPlaylist> {
  const config = sourceOptions(source);
  if (config.playlist) return Promise.resolve(config.playlist);
  const key = JSON.stringify([source.id, source.api, source.subscription_synced_at]);
  const cached = remotePlaylists.get(key);
  if (cached) return cached;
  if (remotePlaylists.size >= 12) {
    const oldest = remotePlaylists.keys().next().value;
    if (oldest) remotePlaylists.delete(oldest);
  }
  const request = loadRemotePlaylist(source.api, source.name, config.headers).catch(error => {
    remotePlaylists.delete(key);
    throw error;
  });
  remotePlaylists.set(key, request);
  return request;
}

function entryId(entry: MediaPlaylist['entries'][number]) {
  return JSON.stringify([entry.group, entry.title]);
}

function matchingLines(playlist: MediaPlaylist, id: string) {
  const lines = new Map<string, MediaPlaylist['entries'][number]>();
  for (const entry of playlist.entries) {
    if (entryId(entry) !== id) continue;
    const headers = Object.entries(entry.headers ?? {}).sort(([a], [b]) => a.localeCompare(b));
    lines.set(JSON.stringify([entry.url, headers]), entry);
  }
  return [...lines.values()];
}

async function loadItems(source: MovieSourceRecord, query: MovieQuery) {
  const playlist = await loadPlaylist(source);
  const keyword = query.keyword?.normalize('NFKC').toLowerCase().trim();
  const byId = new Map<string, MovieItem>();
  for (const entry of playlist.entries) {
    if (query.categoryId && query.categoryId !== 'all' && query.categoryId !== 'group:' + entry.group) continue;
    if (keyword && !entry.title.normalize('NFKC').toLowerCase().includes(keyword)) continue;
    const id = entryId(entry);
    if (!byId.has(id)) byId.set(id, {
      id, sourceId: source.id, sourceKey: source.site_key, title: entry.title,
      posterUrl: entry.poster ?? null, detailUrl: null, year: null, remarks: playlist.live ? '直播 · ' + entry.group : entry.group,
    });
  }
  const page = Math.max(1, query.page ?? 1);
  const size = Math.max(1, Math.min(100, query.pageSize ?? 24));
  return { items: [...byId.values()].slice((page - 1) * size, page * size), page, hasMore: page * size < byId.size };
}

export const mediaPlaylistAdapter: MovieSourceAdapter = {
  id: 'media-playlist',
  supports: source => source.api_kind === 'media-playlist',
  getCapabilities: () => ({ catalog: supported, search: supported, detail: supported, playback: supported }),
  async getCategories(source) {
    const playlist = await loadPlaylist(source);
    return [{ id: 'all', name: '全部' }, ...[...new Set(playlist.entries.map(entry => entry.group))]
      .map(name => ({ id: 'group:' + name, name }))];
  },
  getCatalog: loadItems,
  search: loadItems,
  async getDetail(source, item) {
    const playlist = await loadPlaylist(source);
    const entries = matchingLines(playlist, item.id);
    if (!entries.length) throw new Error('这条视频已从播放列表中移除。');
    return {
      ...item,
      title: entries[0].title,
      posterUrl: entries[0].poster ?? item.posterUrl,
      overview: null,
      episodes: entries.map((entry, index) => ({
        url: entry.url, id: '1', name: '正片', lineId: `${index + 1}`, lineName: `线路 ${index + 1}`,
        mediaEntryId: item.id,
      })),
    };
  },
  async getPlayback(source, episode) {
    const playlist = await loadPlaylist(source);
    const line = episode.mediaEntryId
      ? matchingLines(playlist, episode.mediaEntryId)[Number(episode.lineId) - 1]
      : playlist.entries.find(entry => entry.url === episode.url);
    if (!line || line.url !== episode.url) throw new Error('播放地址已从列表中移除。');
    const headers = { ...sourceOptions(source).headers, ...line.headers };
    return { url: episode.url, kind: 'media', ...(Object.keys(headers).length ? { headers } : {}) };
  },
};
