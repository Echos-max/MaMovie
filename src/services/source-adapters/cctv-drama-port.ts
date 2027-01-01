import { sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import { parse } from 'node-html-parser';
import type { MovieEpisode, MovieFilterDefinition, MovieItem, MovieQuery } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { cctvDramaUrl, cctvLibraryUrl } from '../cctv-drama-source';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';

const origin = 'https://tv.cctv.com';
const seriesPath = /^\/\d{4}\/\d{2}\/\d{2}\/(VIDA[A-Za-z0-9]+)\.shtml$/;
const episodePath = /^\/\d{4}\/\d{2}\/\d{2}\/(VIDE[A-Za-z0-9]+)\.shtml$/;
const supported = { status: 'supported' as const, reason: null };
const dramaRanking = { id: 'cctv-drama-ranking', name: '央视电视剧榜' };

type CctvSection = { id: string; name: string; items: MovieItem[] };
const directoryCache = new SourceCache<CctvSection[]>();
const rankingCache = new SourceCache<{ items: MovieItem[]; expiresAt: number }>();

function cctvPage(value: string | undefined, path: RegExp) {
  if (!value) return null;
  try {
    const url = new URL(value, origin);
    if (!/^(?:tv\.cctv\.com|dianshiju\.cntv\.cn)$/.test(url.hostname) ||
      !/^https?:$/.test(url.protocol) || url.username || url.password || !path.test(url.pathname)) return null;
    return new URL(origin + url.pathname);
  } catch {
    return null;
  }
}

function poster(value: string | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value, origin);
    if (!url.hostname.endsWith('.cctvpic.com') || !/^https?:$/.test(url.protocol) || url.username || url.password) {
      return null;
    }
    return url.href.replace(/^http:/, 'https:');
  } catch {
    return null;
  }
}

async function fetchText(url: URL, referer: string | undefined, source: MovieSourceRecord) {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(url.href, { signal: controller.signal, headers: referer ? { Referer: referer } : undefined });
    if (!response.ok) throw new Error(`央视网 HTTP ${response.status}`);
    if (response.url && new URL(response.url).origin !== url.origin) throw new Error('央视网请求跳转到了其他域名。');
    const text = await readBoundedSourceText(response, 2 * 1024 * 1024, '央视网响应超过大小限制。');
    return text;
  } finally {
    dispose();
  }
}

function readSeriesCard(
  source: MovieSourceRecord,
  title: string,
  href: string | undefined,
  image: string | undefined,
  remarks: string | null,
): MovieItem | null {
  const url = cctvPage(href, seriesPath);
  const id = url && seriesPath.exec(url.pathname)?.[1];
  if (!url || !id || !title) return null;
  return {
    id, title, sourceId: source.id, sourceKey: source.site_key, year: null,
    posterUrl: poster(image), remarks, detailUrl: url.href,
  };
}

async function getDirectory(source: MovieSourceRecord): Promise<CctvSection[]> {
  const cached = directoryCache.get(source);
  if (cached) return cached;
  const doc = parse(await fetchText(new URL(cctvDramaUrl), undefined, source));
  const sections = doc.querySelectorAll('.md_day160114').flatMap(section => {
    const name = section.querySelector('.md_hd .mh_title')?.text.trim() ?? '';
    if (!name || /纪录片|动画片/.test(name)) return [];
    const items = new Map<string, MovieItem>();
    for (const card of section.querySelectorAll('.text_box')) {
      const link = card.querySelector('h2 a[href]');
      const title = link?.text.trim().replace(/^《(.+)》$/, '$1') ?? '';
      const item = readSeriesCard(source, title, link?.getAttribute('href'),
        card.querySelector('img')?.getAttribute('src'), card.querySelector('p')?.text.trim() || null);
      if (item && !items.has(item.id)) items.set(item.id, item);
    }
    return items.size ? [{ id: name, name, items: [...items.values()] }] : [];
  });
  if (!sections.length) throw new Error('未找到央视经典长剧片单。');
  directoryCache.set(source, sections);
  return sections;
}

async function getDramaRanking(source: MovieSourceRecord) {
  const cached = rankingCache.get(source);
  if (cached && cached.expiresAt > Date.now()) return cached.items;
  const doc = parse(await fetchText(new URL('/rankings/', origin), undefined, source));
  const section = doc.querySelectorAll('.md').find(element =>
    element.querySelector('.md_hd')?.text.replace(/\s+/g, '').startsWith('电视剧'));
  const items = section?.querySelectorAll('.jiemuguanwang18043_bangdan_con02 li').flatMap(card => {
    const link = card.querySelector('.text a[href]');
    const item = readSeriesCard(source, link?.text.trim() ?? '', link?.getAttribute('href'),
      card.querySelector('img')?.getAttribute('src'), card.querySelector('.number')?.text.trim() || null);
    return item ? [item] : [];
  }) ?? [];
  if (!items.length) throw new Error('未找到央视电视剧榜。');
  rankingCache.set(source, { items, expiresAt: Date.now() + 5 * 60_000 });
  return items;
}

function paginate(items: MovieItem[], query: MovieQuery) {
  const page = Math.max(1, Math.floor(query.page || 1));
  const size = Math.max(1, Math.min(100, Math.floor(query.pageSize || 24)));
  return { items: items.slice((page - 1) * size, page * size), page, hasMore: page * size < items.length };
}

export const cctvDramaPort: CspPortAdapter = {
  getCapabilities: source => ({
    catalog: supported, detail: supported, playback: supported,
    search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '订阅未启用搜索。' },
  }),
  async getCategories(source) {
    const categories = (await getDirectory(source)).map(({ id, name }) => ({ id, name }));
    return [...categories, dramaRanking];
  },
  async getCatalog(source, query) {
    if (query.categoryId === dramaRanking.id) return paginate(await getDramaRanking(source), query);
    const directory = await getDirectory(source);
    const groups = query.categoryId ? directory.filter(group => group.id === query.categoryId) : directory;
    return paginate(groups.flatMap(group => group.items), query);
  },
  async search(source, query) {
    const keyword = query.keyword?.trim().toLowerCase();
    if (!keyword) throw new Error('请输入搜索关键词。');
    const [directory, rankings] = await Promise.allSettled([getDirectory(source), getDramaRanking(source)]);
    if (directory.status === 'rejected' && rankings.status === 'rejected') throw directory.reason;
    const items = new Map<string, MovieItem>();
    if (directory.status === 'fulfilled') {
      for (const group of directory.value) {
        for (const item of group.items) items.set(item.id, item);
      }
    }
    if (rankings.status === 'fulfilled') {
      for (const item of rankings.value) {
        if (!items.has(item.id)) items.set(item.id, item);
      }
    }
    return paginate([...items.values()].filter(item => item.title.toLowerCase().includes(keyword)), query);
  },
  async getDetail(source, item) {
    const url = cctvPage(item.detailUrl ?? undefined, seriesPath);
    if (!url || seriesPath.exec(url.pathname)?.[1] !== item.id) throw new Error('无效的央视剧集详情。');
    const doc = parse(await fetchText(url, undefined, source));
    const episodes = new Map<string, MovieEpisode>();
    for (const link of doc.querySelectorAll('a[href*="VIDE"]')) {
      const title = link.getAttribute('title')?.trim() || link.text.trim();
      const number = /第\s*(\d+)\s*集/.exec(title)?.[1];
      const page = cctvPage(link.getAttribute('href'), episodePath);
      const id = page && episodePath.exec(page.pathname)?.[1];
      if (!page || !id || !number || episodes.has(id)) continue;
      episodes.set(id, { id, name: title, url: page.href, lineName: '央视网', lineId: 'cctv-drama' });
    }
    const sorted = [...episodes.values()].sort((left, right) =>
      Number(/第\s*(\d+)\s*集/.exec(left.name)?.[1]) - Number(/第\s*(\d+)\s*集/.exec(right.name)?.[1]));
    return {
      ...item,
      overview: doc.querySelector('meta[property="og:description"], meta[name="description"]')?.getAttribute('content') ?? item.remarks,
      posterUrl: poster(doc.querySelector('meta[property="og:image"]')?.getAttribute('content')) ?? item.posterUrl,
      episodes: sorted,
    };
  },
  async getPlayback(source, episode) {
    const url = cctvPage(episode.url, episodePath);
    if (!url || episodePath.exec(url.pathname)?.[1] !== episode.id) throw new Error('无效的央视播放页。');
    const page = await fetchText(url, undefined, source);
    const pid = /\b(?:guid|videoCenterId)\s*[:=]\s*["']([a-f0-9]{32})["']/i.exec(page)?.[1];
    if (!pid) throw new Error('未找到央视网站公布的视频标识。');
    const api = new URL('https://vdn.apps.cntv.cn/api/getHttpVideoInfo.do');
    api.searchParams.set('pid', pid);
    const info = JSON.parse(await fetchText(api, url.href, source));
    if (info?.ack !== 'yes' || String(info.public) !== '1' || String(info.play) !== '1' ||
      String(info.is_protected) !== '0' || String(info.is_preview) !== '0' || String(info.is_invalid_copyright) !== '0' ||
      typeof info.hls_url !== 'string' || !/^https:\/\//i.test(info.hls_url)) {
      throw new Error('央视网未提供此集的公开完整播放线路。');
    }
    const media = new URL(info.hls_url);
    if (media.username || media.password || !/\.m3u8$/i.test(media.pathname)) {
      throw new Error('央视网返回了无效的 HLS 播放地址。');
    }
    return { url: media.href, headers: { Referer: url.href } };
  },
};

const libraryPageSize = 24;
const fullLibrary = 'all';
const libraryMenus = new SourceCache<{
  categories: { id: string; name: string }[];
  filters: MovieFilterDefinition[];
}>();

async function getLibraryMenu(source: MovieSourceRecord) {
  const cached = libraryMenus.get(source);
  if (cached) return cached;
  const doc = parse(await fetchText(new URL(cctvLibraryUrl), undefined, source));
  function options(selector: string, attribute: string) {
    return doc.querySelectorAll(selector).flatMap(link => {
      const label = link.text.trim();
      const value = link.getAttribute(attribute);
      return label && value !== undefined ? [{ label, value }] : [];
    });
  }
  const categories = options('#fenlei li[datalx]', 'datalx').map(({ label, value }) => ({
    id: value || fullLibrary, name: label,
  }));
  if (!categories.length) throw new Error('未找到央视电视剧片库分类。');
  const filters = [
    { id: 'genre', name: '题材', options: options('#pindao li[datacd]', 'datacd') },
    { id: 'year', name: '年份', options: options('#nianfen li[datanf]', 'datanf') },
  ].filter(group => group.options.length > 1);
  const menu = { categories, filters };
  libraryMenus.set(source, menu);
  return menu;
}

export const cctvLibraryPort: CspPortAdapter = {
  getCapabilities: () => ({
    catalog: supported, detail: supported, playback: supported,
    search: { status: 'unsupported', reason: '此片库可按地区、题材和年份浏览。' },
  }),
  async getCategories(source) {
    return (await getLibraryMenu(source)).categories;
  },
  async getFilters(source) {
    return (await getLibraryMenu(source)).filters;
  },
  async getCatalog(source, query) {
    const page = Math.max(1, Math.floor(query.page || 1));
    const category = query.categoryId || fullLibrary;
    const menu = await getLibraryMenu(source);
    if (!menu.categories.some(entry => entry.id === category)) throw new Error('无效的央视片库分类。');
    const api = new URL('https://api.cntv.cn/list/getVideoAlbumList');
    const params = {
      channelid: 'CHAL1460955853485115', fc: '电视剧', serviceId: 'tvcctv',
      area: category === fullLibrary ? '' : category,
      p: String(page), n: String(libraryPageSize), topv: '1', t: 'jsonp', cb: 'Callback',
    };
    for (const [key, value] of Object.entries(params)) api.searchParams.set(key, value);
    for (const group of menu.filters) {
      const selected = query.filters?.[group.id];
      if (selected && group.options.some(option => option.value === selected)) {
        api.searchParams.set(group.id === 'genre' ? 'sc' : group.id, selected);
      }
    }
    const response = await fetchText(api, cctvLibraryUrl, source);
    const json = /^\s*Callback\s*\(([\s\S]*)\)\s*;?\s*$/.exec(response)?.[1];
    const data = JSON.parse(json ?? response)?.data;
    if (!Array.isArray(data?.list)) throw new Error('央视片库返回了无法识别的剧目列表。');
    const items = new Map<string, MovieItem>();
    for (const entry of data.list) {
      if (typeof entry?.title !== 'string' || typeof entry.url !== 'string') continue;
      const item = readSeriesCard(source, entry.title.trim().replace(/^《(.+)》$/, '$1'),
        entry.url, typeof entry.image === 'string' ? entry.image : undefined,
        typeof entry.brief === 'string' ? entry.brief : null);
      if (item && !items.has(item.id)) {
        const year = /^(?:19|20)\d{2}$/.test(String(entry.year)) ? String(entry.year) : null;
        items.set(item.id, { ...item, year });
      }
    }
    return { items: [...items.values()], page, hasMore: items.size > 0 && page * libraryPageSize < Number(data.total) };
  },
  getDetail: cctvDramaPort.getDetail,
  getPlayback: cctvDramaPort.getPlayback,
};
