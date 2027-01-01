import { sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import { parse, type HTMLElement } from 'node-html-parser';
import type { MovieCategory, MovieEpisode, MovieItem } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';

const origin = 'https://hongguoduanju.com';
const ranking = '/rank/hot-comic-drama';
const categoryRoot = '/category/comic-drama';
const catalogPath = /^\/(?:rank\/(?:hot|new|hot-search)-comic-drama|category\/comic-drama(?:\/[a-z0-9-]+)?)$/;
const playerPath = /^\/player\/(\d+)(?:\/[\w-]+)?$/;
const menus = new SourceCache<MovieCategory[]>();
const supported = { status: 'supported' as const, reason: null };

type JsonRecord = Record<string, unknown>;
const record = (value: unknown): JsonRecord =>
  value != null && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {};
const records = (value: unknown) => Array.isArray(value) ? value.map(record) : [];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

function parseUrl(value: unknown, sameOrigin = true): URL | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw, origin);
    return url.protocol === 'https:' && !url.username && !url.password && (!sameOrigin || url.origin === origin)
      ? url : null;
  } catch {
    return null;
  }
}

async function fetchPage(url: URL, source: MovieSourceRecord): Promise<HTMLElement> {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(url.href, { signal: controller.signal });
    if (!response.ok) throw new Error(`红果短剧 HTTP ${response.status}`);
    if (response.url && !parseUrl(response.url)) throw new Error('红果网页跳转到了其他域名。');
    const html = await readBoundedSourceText(response, 2 * 1024 * 1024, '红果网页超过大小限制。');
    return parse(html);
  } finally {
    dispose();
  }
}

function structuredData(page: HTMLElement): JsonRecord[] {
  return page.querySelectorAll('script[type="application/ld+json"]').flatMap(script => {
    try {
      const node = record(JSON.parse(script.text));
      return Array.isArray(node['@graph']) ? records(node['@graph']) : [node];
    } catch {
      return [];
    }
  });
}

function readItems(source: MovieSourceRecord, page: HTMLElement) {
  const items = new Map<string, MovieItem>();
  function add(detail: unknown, name: unknown, image: unknown) {
    const url = parseUrl(detail);
    const id = url?.pathname === '/detail' ? url.searchParams.get('series_id') : null;
    const title = text(name);
    if (!id || !/^\d+$/.test(id) || !title || items.has(id)) return;
    items.set(id, {
      id, title, remarks: null, sourceId: source.id, sourceKey: source.site_key,
      detailUrl: `${origin}/detail?series_id=${id}`, posterUrl: parseUrl(image, false)?.href ?? null, year: null,
    });
  }
  const list = structuredData(page).find(node => node['@type'] === 'ItemList');
  for (const entry of records(list?.itemListElement)) add(entry.url, entry.name, entry.image);
  for (const link of page.querySelectorAll('a[href^="/detail?series_id="]')) {
    const image = link.querySelector('img');
    if (image) add(link.getAttribute('href'), image.getAttribute('alt'), image.getAttribute('src'));
  }
  return [...items.values()];
}

export const hongguoPort: CspPortAdapter = {
  getCapabilities: () => ({
    catalog: supported, detail: supported, playback: supported,
    search: { status: 'unsupported', reason: '此适配使用红果公开分类和榜单，网页搜索接口尚未接入。' },
  }),
  async getCategories(source) {
    const cached = menus.get(source);
    if (cached) return cached;
    const doc = await fetchPage(new URL(categoryRoot, origin), source);
    const categories = new Map<string, MovieCategory>([[ranking, { id: ranking, name: '漫剧热播榜' }]]);
    for (const link of doc.querySelectorAll('a[href]')) {
      const id = link.getAttribute('href') ?? '';
      const name = link.text.trim();
      if (id.startsWith(`${categoryRoot}/`) && catalogPath.test(id) && name && !categories.has(id)) {
        categories.set(id, { id, name });
      }
    }
    const result = [...categories.values()];
    menus.set(source, result);
    return result;
  },
  async getCatalog(source, query) {
    const path = query.categoryId || ranking;
    if (!catalogPath.test(path)) throw new Error('无效的红果漫剧分类。');
    const page = Math.max(1, Math.floor(query.page || 1));
    const url = new URL(path, origin);
    if (page > 1) url.searchParams.set('page', String(page));
    const doc = await fetchPage(url, source);
    const items = readItems(source, doc);
    const hasMore = doc.querySelectorAll('a[href]').some(link => {
      const target = parseUrl(link.getAttribute('href'));
      return target?.pathname === path && Number(target.searchParams.get('page')) === page + 1;
    });
    return { items, page, hasMore: items.length > 0 && hasMore };
  },
  async getDetail(source, item) {
    if (!/^\d+$/.test(item.id)) throw new Error('无效的红果剧集 ID。');
    const page = await fetchPage(new URL(`/detail?series_id=${item.id}`, origin), source);
    const season = structuredData(page).find(node => node['@type'] === 'TVSeason');
    if (!season) throw new Error('未找到红果剧目信息。');
    const episodes = new Map<number, MovieEpisode>();
    for (const entry of records(season.episode)) {
      const url = parseUrl(entry.url);
      const number = Number(entry.episodeNumber);
      if (!url || playerPath.exec(url.pathname)?.[1] !== item.id || !Number.isSafeInteger(number) || number < 1) continue;
      const id = String(number);
      episodes.set(number, { id, name: `第 ${id} 集`, url: url.pathname, lineName: '红果官网公开线路', lineId: 'hongguo-public' });
    }
    const count = Number(season.numberOfEpisodes);
    const note = Number.isSafeInteger(count) && count > episodes.size
      ? `官网显示共 ${count} 集，当前网页列出 ${episodes.size} 集。播放取决于各集是否提供公开线路。` : '';
    return {
      ...item, title: text(season.name) || item.title,
      overview: [text(season.description), note].filter(Boolean).join('\n\n') || null,
      posterUrl: parseUrl(Array.isArray(season.image) ? season.image[0] : season.image, false)?.href ?? item.posterUrl,
      year: /^\d{4}/.exec(text(season.datePublished))?.[0] ?? item.year,
      episodes: [...episodes].sort(([left], [right]) => left - right).map(([, episode]) => episode),
    };
  },
  async getPlayback(source, episode) {
    if (!playerPath.test(episode.url)) throw new Error('无效的红果播放页。');
    const url = new URL(episode.url, origin);
    const page = await fetchPage(url, source);
    const media = parseUrl(page.querySelector('video[src], video source[src]')?.getAttribute('src'));
    if (!media || !/^\/video\/public\/[\w/-]+\.mp4$/i.test(media.pathname)) {
      throw new Error('此集的红果网页没有公开 MP4 地址。');
    }
    return { url: media.href, headers: { Referer: url.href } };
  },
};
