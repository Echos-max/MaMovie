import { sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import { parse } from 'node-html-parser';
import type { MovieCategory, MovieEpisode, MovieItem } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';

type Row = Record<string, unknown>;
const row = (value: unknown): Row =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : [];
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';

const origin = 'https://www.kuaikaw.cn';
const videoHost = 'dzzt-video.cbread.cn';
const categoryIdPattern = /^\d+(?:-\d+)*$/;
const episodePath = /^\/episode\/(\d+)\/(\d+)$/;
const comicTags = new Set(['2D漫', '3D漫', '漫剧', '小说漫', '仿真人动态漫', '沙雕漫']);
const categoriesCache = new SourceCache<MovieCategory[]>();
const supported = { status: 'supported' as const, reason: null };

function numericId(value: unknown): string {
  const id = typeof value === 'number' && Number.isSafeInteger(value) ? String(value) : text(value);
  return /^\d+$/.test(id) ? id : '';
}

function isFree(chapter: Row) {
  return chapter.isCharge === 0 || chapter.isCharge === '0';
}

function httpsUrl(value: unknown): URL | null {
  const raw = text(value);
  if (!raw) return null;
  try {
    const url = new URL(raw, origin);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

async function fetchProps(path: string, source: MovieSourceRecord): Promise<Row> {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(new URL(path, origin).href, { signal: controller.signal });
    if (!response.ok) throw new Error(`河马剧场 HTTP ${response.status}`);
    if (response.url && new URL(response.url).origin !== origin) throw new Error('河马剧场页面跳转到了其他域名。');
    const html = await readBoundedSourceText(response, 2 * 1024 * 1024, '河马剧场页面超过大小限制。');
    const data = parse(html).querySelector('script#__NEXT_DATA__[type="application/json"]')?.text;
    if (!data) throw new Error('未找到河马剧场公开页面数据。');
    return row(row(row(JSON.parse(data)).props).pageProps);
  } finally {
    dispose();
  }
}

/** The public search page posts to the site's own JSON API. */
async function searchBooks(keyword: string, page: number, source: MovieSourceRecord): Promise<Row> {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(new URL('/seo/video/6007', origin).href, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Accept: 'application/json, text/plain, */*',
        'Content-Type': 'application/json',
        pname: 'www.kuaikaw.cn',
        Origin: origin,
        Referer: origin + '/',
      },
      body: JSON.stringify({ sourceType: 1, keyword, index: page }),
    });
    if (!response.ok) throw new Error(`河马剧场搜索 HTTP ${response.status}`);
    if (response.url && new URL(response.url).origin !== origin) throw new Error('河马剧场搜索跳转到了其他域名。');
    const text = await readBoundedSourceText(response, 2 * 1024 * 1024, '河马剧场搜索响应超过大小限制。');
    const payload = row(JSON.parse(text));
    if (Number(payload.retCode) !== 0) throw new Error('河马剧场搜索没有返回可用结果。');
    return row(payload.data);
  } finally {
    dispose();
  }
}

function bookItems(source: MovieSourceRecord, books: unknown): MovieItem[] {
  return rows(books).flatMap(book => {
    const id = numericId(book.bookId);
    const title = text(book.bookName);
    if (!id || !title) return [];
    return [{
      id, title, sourceId: source.id, sourceKey: source.site_key, year: null,
      posterUrl: httpsUrl(book.coverWap)?.href ?? null,
      detailUrl: `${origin}/drama/${id}`, remarks: text(book.statusDesc) || null,
    }];
  });
}

async function getCategories(source: MovieSourceRecord) {
  const cached = categoriesCache.get(source);
  if (cached) return cached;
  const props = await fetchProps('/browse', source);
  const categories = new Map<string, MovieCategory>();
  for (const group of rows(props.typeThreeList)) {
    const name = text(group.name);
    const ids = Array.isArray(group.typeThreeIds) ? group.typeThreeIds.map(numericId) : [];
    if (comicTags.has(name) && ids.length && ids.every(Boolean)) {
      const id = ids.join('-');
      categories.set(id, { id, name });
    }
  }
  const result = [...categories.values()];
  if (!result.length) throw new Error('未找到河马漫剧分类。');
  categoriesCache.set(source, result);
  return result;
}

export const hemaPort: CspPortAdapter = {
  getCapabilities: source => ({
    catalog: supported, detail: supported, playback: supported,
    search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '订阅未启用搜索。' },
  }),
  getCategories,
  async getCatalog(source, query) {
    const categories = await getCategories(source);
    const category = query.categoryId || categories[0].id;
    if (!categoryIdPattern.test(category) || !categories.some(entry => entry.id === category)) {
      throw new Error('无效的河马漫剧分类。');
    }
    const page = Math.max(1, Math.floor(query.page || 1));
    const props = await fetchProps(page === 1 ? `/browse/${category}` : `/browse/${category}/${page}`, source);
    if (Number(props.page) !== page) throw new Error('河马剧场返回了错误的分页。');
    const items = bookItems(source, props.bookList);
    return { items, page, hasMore: items.length > 0 && page < Number(props.pages) };
  },
  async search(source, query) {
    const keyword = query.keyword?.trim();
    if (!keyword) throw new Error('请输入搜索关键词。');
    const page = Math.max(1, Math.floor(query.page || 1));
    const data = await searchBooks(keyword, page, source);
    const items = bookItems(source, data.bookList);
    const total = Number(data.totalSize);
    return {
      items, page,
      hasMore: items.length > 0 && (Number.isFinite(total) ? page * 10 < total : Boolean(data.isMore)),
    };
  },
  async getDetail(source, item) {
    if (!numericId(item.id)) throw new Error('无效的河马剧集 ID。');
    const props = await fetchProps(`/drama/${item.id}`, source);
    const book = row(props.bookInfoVo);
    if (numericId(book.bookId) !== item.id) throw new Error('河马剧集详情与请求不一致。');
    const chapters = rows(props.chapterList);
    const episodes = new Map<string, MovieEpisode>();
    for (const chapter of chapters) {
      const id = numericId(chapter.chapterId);
      if (!id || !isFree(chapter)) continue;
      episodes.set(id, {
        id, name: text(chapter.chapterName) || `第 ${numericId(chapter.chapterIndex) || episodes.size + 1} 集`,
        url: `/episode/${item.id}/${id}`, lineId: 'hema-public', lineName: '河马官网免费线路',
      });
    }
    const count = numericId(book.totalChapterNum);
    const note = count ? `官网共 ${count} 集，当前公开免费 ${episodes.size} 集。` : '';
    return {
      ...item, title: text(book.bookName) || item.title,
      posterUrl: httpsUrl(book.coverWap)?.href ?? item.posterUrl,
      overview: [text(book.introduction), note].filter(Boolean).join('\n\n') || null,
      episodes: [...episodes.values()],
    };
  },
  async getPlayback(source, episode) {
    const match = episodePath.exec(episode.url);
    if (!match || match[2] !== episode.id) throw new Error('无效的河马分集。');
    const props = await fetchProps(episode.url, source);
    if (numericId(row(props.bookInfoVo).bookId) !== match[1]) throw new Error('河马播放页与请求不一致。');
    const chapter = rows(props.chapterList).find(item => numericId(item.chapterId) === match[2]);
    if (!chapter || !isFree(chapter)) throw new Error('此集未在河马官网免费开放。');
    const video = row(chapter.chapterVideoVo);
    for (const [value, extension] of [[video.mp4, '.mp4'], [video.m3u8, '.m3u8']] as const) {
      const media = httpsUrl(value);
      if (media?.hostname === videoHost && media.pathname.toLowerCase().endsWith(extension)) {
        return { url: media.href, headers: { Referer: origin + episode.url } };
      }
    }
    throw new Error('此集未提供河马官网的直播放地址。');
  },
};
