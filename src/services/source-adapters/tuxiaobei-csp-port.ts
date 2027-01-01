import { sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import { parse, type HTMLElement } from 'node-html-parser';
import type { MovieCategory, MovieEpisode, MovieItem, MovieQuery } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';

const website = 'https://www.tuxiaobei.com';
const mobile = 'https://shiniu.tuxiaobei.com';
const cdn = 'resource-cdn.tuxiaobei.com';
const catalogPath = '/gushi/zhuanti';
const directory = new SourceCache<MovieCategory[]>();
type StoryAlbum = { overview: string | null; stories: MovieItem[] };
const albumCache = new SourceCache<Map<string, StoryAlbum>>();
const supported = { status: 'supported' as const, reason: null };

async function fetchPage(url: URL, source: MovieSourceRecord): Promise<HTMLElement> {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(url.href, { signal: controller.signal });
    if (!response.ok) throw new Error(`兔小贝 HTTP ${response.status}`);
    if (response.url && new URL(response.url).origin !== url.origin) {
      throw new Error('兔小贝页面跳转到其他域名。');
    }
    const html = await readBoundedSourceText(response, 1024 * 1024, '兔小贝页面超过大小限制。');
    return parse(html);
  } finally {
    dispose();
  }
}

function cdnUrl(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value, website);
    return url.protocol === 'https:' && url.hostname === cdn && !url.username && !url.password
      ? url : null;
  } catch {
    return null;
  }
}

async function getAlbums(source: MovieSourceRecord) {
  const cached = directory.get(source);
  if (cached) return cached;
  // Discover the catalogue from the navigation published on a known public story album.
  const doc = await fetchPage(new URL(`${catalogPath}?id=90`, website), source);
  const albums = new Map<string, MovieCategory>();
  for (const link of doc.querySelectorAll('a[href]')) {
    const id = /^\/gushi\/zhuanti\?id=(\d+)$/.exec(link.getAttribute('href') ?? '')?.[1];
    const name = link.text.trim();
    if (id && name && !albums.has(id)) albums.set(id, { id, name });
  }
  const categories = [...albums.values()];
  if (!categories.length) throw new Error('未找到兔小贝故事专题。');
  directory.set(source, categories);
  return categories;
}

async function getAlbum(source: MovieSourceRecord, id: string) {
  if (!/^\d+$/.test(id)) throw new Error('无效的故事专题。');
  const albums = albumCache.get(source) ?? new Map<string, StoryAlbum>();
  const cached = albums.get(id);
  if (cached) return cached;
  const doc = await fetchPage(new URL(`${catalogPath}?id=${id}`, website), source);
  const stories = new Map<string, MovieItem>();
  for (const link of doc.querySelectorAll('a[href^="/play/"]')) {
    const path = link.getAttribute('href') ?? '';
    const storyId = /^\/play\/(\d+)$/.exec(path)?.[1];
    const title = link.querySelector('.tit')?.text.trim();
    if (!storyId || !title || stories.has(storyId)) continue;
    stories.set(storyId, {
      id: storyId, title, sourceId: source.id, sourceKey: source.site_key, year: null,
      posterUrl: cdnUrl(link.querySelector('img')?.getAttribute('src'))?.href ?? null,
      remarks: link.querySelector('.num')?.text.trim() || null,
      detailUrl: website + path,
    });
  }
  if (!stories.size) throw new Error('未找到兔小贝故事分集。');
  const album = {
    stories: [...stories.values()],
    overview: doc.querySelector('meta[name="description"]')?.getAttribute('content') ?? null,
  };
  if (albums.size >= 8) {
    const oldest = albums.keys().next().value;
    if (oldest) albums.delete(oldest);
  }
  albums.set(id, album);
  albumCache.set(source, albums);
  return album;
}

function listPage(items: MovieItem[], query: MovieQuery) {
  const page = Math.max(1, Math.floor(query.page || 1));
  const size = Math.max(1, Math.min(100, Math.floor(query.pageSize || 24)));
  return { items: items.slice((page - 1) * size, page * size), page, hasMore: page * size < items.length };
}

function episode(story: MovieItem): MovieEpisode {
  return { id: story.id, name: story.title, url: story.id, lineId: 'tuxiaobei', lineName: '兔小贝' };
}

async function getStoryPage(id: string, source: MovieSourceRecord) {
  if (!/^\d+$/.test(id)) throw new Error('无效的兔小贝分集。');
  const url = new URL(`/play/${id}`, mobile);
  const doc = await fetchPage(url, source);
  const title = doc.querySelector('h1');
  if (!title?.parentNode?.text.trim().endsWith('/故事')) throw new Error('此条目不属于兔小贝故事。');
  return { url, title: title.text.trim(), player: doc.querySelector('mip-search-video[video-src]') };
}

export const tuxiaobeiPort: CspPortAdapter = {
  getCapabilities: source => ({
    catalog: supported, detail: supported, playback: supported,
    search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '订阅未启用搜索。' },
  }),
  getCategories: getAlbums,
  async getCatalog(source, query) {
    if (query.categoryId) return listPage((await getAlbum(source, query.categoryId)).stories, query);
    const categories = await getAlbums(source);
    const albums: MovieItem[] = categories.map(({ id, name }) => ({
      id: `album:${id}`, title: name, sourceId: source.id, sourceKey: source.site_key,
      year: null, posterUrl: null, remarks: null, detailUrl: `${website}${catalogPath}?id=${id}`,
    }));
    return listPage(albums, query);
  },
  async search(source, query) {
    const keyword = query.keyword?.trim().toLowerCase();
    if (!keyword) throw new Error('请输入搜索关键词。');
    const categories = await getAlbums(source);
    const matches = new Map<string, MovieItem>();
    for (const { id, name } of categories) {
      const { stories } = await getAlbum(source, id);
      for (const story of stories) {
        if (name.toLowerCase().includes(keyword) || story.title.toLowerCase().includes(keyword)) matches.set(story.id, story);
      }
    }
    return listPage([...matches.values()], query);
  },
  async getDetail(source, item) {
    const albumId = /^album:(\d+)$/.exec(item.id)?.[1];
    if (albumId) {
      const album = await getAlbum(source, albumId);
      return { ...item, overview: album.overview, posterUrl: album.stories[0].posterUrl, episodes: album.stories.map(episode) };
    }
    const story = await getStoryPage(item.id, source);
    const title = story.title || item.title;
    return {
      ...item, title, overview: item.remarks,
      posterUrl: cdnUrl(story.player?.getAttribute('poster'))?.href ?? item.posterUrl,
      episodes: story.player ? [episode({ ...item, title })] : [],
    };
  },
  async getPlayback(source, selectedEpisode) {
    const story = await getStoryPage(selectedEpisode.url, source);
    const media = cdnUrl(story.player?.getAttribute('video-src'));
    if (!media || !/\.mp4$/i.test(media.pathname)) throw new Error('此故事没有公开的 MP4 播放地址。');
    return { url: media.href, headers: { Referer: story.url.href } };
  },
};
