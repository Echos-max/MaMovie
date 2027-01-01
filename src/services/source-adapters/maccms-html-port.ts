import { sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import { parse, type HTMLElement } from 'node-html-parser';
import type { MovieEpisode, MovieFilterDefinition, MovieItem, MovieQuery } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import { readMovieFields } from '../movie-identity';
import type { CspPortAdapter } from './csp-port-registry';
import { embeddedPlaylist, legacyMacCms } from './legacy-maccms';
import { pageMedia } from './rule-request';
import { SourceCache } from './source-cache';

const detailPath = /^\/(?:vod)?detail\/(?:id\/)?(\d+)\.html$/i;
function episodeIdentity(path: string) {
  const parts = /^\/(?:vod)?play\/(\d+)-(\d+)-(\d+)\.html$/i.exec(path)
    ?? /^\/(?:vod)?play\/id\/(\d+)\/sid\/(\d+)\/nid\/(\d+)\.html$/i.exec(path);
  if (!parts) return null;
  const [, videoId, lineId, index] = parts;
  return { videoId, lineId, id: [videoId, lineId, index].join('-') };
}
const categoryPath = /^\/(vod)?(type|show)\/(\d+)(?:-{11})?\.html$/i;
const supported = { status: 'supported' as const, reason: null };
const slots: Record<string, number> = { 地区: 1, 排序: 2, 剧情: 3, 语言: 4, 字母: 5, 年份: 11 };
type Navigation = {
  categories: { id: string; name: string }[];
  short: boolean;
  searchPath?: string;
  typeOnly: Set<string>;
};
const categoryCache = new SourceCache<Navigation>();
const loadingMenus = new SourceCache<Promise<Navigation>>();
const searchCache = new SourceCache<Map<string, URL>>();

function webUrl(value: string | undefined, base?: URL) {
  if (!value?.trim()) return null;
  try {
    const url = resolveSourceHttpUrl(value, base);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

function sameSite(value: string | undefined, base: URL) {
  const url = webUrl(value, base);
  return url?.origin === base.origin ? url : null;
}

async function load(url: URL, source: MovieSourceRecord) {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(url.href, { signal: controller.signal, headers: { Accept: 'text/html' } });
    if (!response.ok) throw new Error('影视网页 HTTP ' + response.status);
    if (response.url && !sameSite(response.url, url)) throw new Error('影视网页已跳转到另一个站点。');
    const html = await readBoundedSourceText(response, 2 * 1024 * 1024, '影视网页超过 2 MB。');
    return parse(html);
  } finally {
    dispose();
  }
}

function label(element: HTMLElement | null | undefined) {
  return element?.text.replace(/\s+/g, ' ').trim() || '';
}

function attribute(element: HTMLElement | null, names: string[]) {
  return names.map(name => element?.getAttribute(name)?.trim()).find(Boolean);
}

function poster(element: HTMLElement | null, base: URL) {
  return webUrl(attribute(element, ['data-original', 'data-src', 'data-lazy-src', 'src']), base)?.href ?? null;
}

function readItems(source: MovieSourceRecord, doc: HTMLElement, base: URL) {
  const cards = new Map<string, MovieItem>();
  for (const link of doc.querySelectorAll('a[href*="/voddetail/"], a[href*="/detail/"]')) {
    const url = sameSite(link.getAttribute('href'), base);
    const id = url && detailPath.exec(url.pathname)?.[1];
    if (!id || !url) continue;
    const image = link.querySelector('img');
    const title = attribute(link, ['title', 'aria-label']) || attribute(image, ['alt']) || label(link);
    if (!title || /^(?:详情.*|查看详情.*)$/.test(title)) continue;
    const posterUrl = poster(image, url) || poster(link, url);
    const existing = cards.get(id);
    if (existing && (existing.posterUrl || !posterUrl)) continue;
    cards.set(id, {
      id, sourceId: source.id, sourceKey: source.site_key, title, posterUrl, detailUrl: url.href, year: null,
      remarks: label(link.querySelector('.pic-text, .module-item-note, .video-serial')) || null,
    });
  }
  return [...cards.values()];
}

function readFilters(doc: HTMLElement, url: URL, category: string): MovieFilterDefinition[] {
  return doc.querySelectorAll('.myui-screen__list').flatMap(group => {
    const name = label(group.querySelector('li')).replace(/[：:]$/, '');
    const slot = Object.hasOwn(slots, name) ? slots[name] : undefined;
    if (slot == null) return [];
    const options = group.querySelectorAll('a[href]').flatMap(link => {
      const parts = catalogParts(sameSite(link.getAttribute('href'), url));
      const text = label(link);
      return parts?.[0] === category && text ? [{ label: text, value: parts[slot] }] : [];
    });
    return options.length > 1 ? [{ id: name, name, options }] : [];
  });
}

function catalogParts(url: URL | null) {
  const match = url && /^\/(?:vod)?show\/([^/]+)\.html$/i.exec(url.pathname);
  const parts = match?.[1].split('-');
  return parts?.length === 12 ? parts : null;
}

function readEpisodes(doc: HTMLElement, base: URL, videoId: string) {
  const episodes = new Map<string, MovieEpisode>();
  const panels = doc.querySelectorAll('.myui-content__list, .stui-content__playlist, .play-list, .module-play-list, .module-play-list-content, [id^="playlist"]');
  for (const panel of panels.length ? panels : [doc]) {
    const panelId = panel.getAttribute('id');
    const tab = panelId && /^[\w-]+$/.test(panelId)
      ? doc.querySelector('a[href="#' + panelId + '"]') : null;
    for (const link of panel.querySelectorAll('a[href*="/vodplay/"], a[href*="/play/"]')) {
      const url = sameSite(link.getAttribute('href'), base);
      const match = url && episodeIdentity(url.pathname);
      const name = label(link);
      if (!url || !match || match.videoId !== videoId || !name || episodes.has(match.id)) continue;
      const { id, lineId } = match;
      episodes.set(id, { id, name, lineId, lineName: label(tab) || '线路 ' + lineId, url: url.href });
    }
  }
  return [...episodes.values()].sort((a, b) => {
    const [, lineA, indexA] = a.id.split('-').map(Number);
    const [, lineB, indexB] = b.id.split('-').map(Number);
    return lineA - lineB || indexA - indexB;
  });
}

function detailFields(doc: HTMLElement) {
  const fields: Record<string, string[]> = Object.create(null);
  for (const node of doc.querySelectorAll('.myui-content__detail p, .module-info-item, .stui-content__detail p')) {
    let field = '';
    for (const child of node.querySelectorAll('span, a')) {
      const text = label(child);
      if (!text) continue;
      const key = /^(主演|演员|导演|地区|语言|分类|类型|年份)[：:]?$/.exec(text)?.[1];
      if (key) { field = key; continue; }
      if (field && child.tagName === 'A') (fields[field] ??= []).push(text);
    }
  }
  return readMovieFields({
    actors: fields['主演'] ?? fields['演员'], directors: fields['导演'],
    genres: fields['分类'] ?? fields['类型'], area: fields['地区']?.join(' / '),
    lang: fields['语言']?.join(' / '),
    vod_score: label(doc.querySelector('#rating .branch, .module-info-rating .score')),
  });
}

const pageOf = (query: MovieQuery) =>
  Number.isSafeInteger(query.page) && query.page! > 0 ? query.page! : 1;

function makePort(base: URL, hideShortDrama = false): CspPortAdapter {
  async function readNavigation(source: MovieSourceRecord): Promise<Navigation> {
    const doc = await load(base, source);
    const categories = new Map<string, string>();
    const shortTypes = new Set<string>();
    const shortShows = new Set<string>();
    let hasVodLinks = false;
    for (const link of doc.querySelectorAll('a[href]')) {
      const url = sameSite(link.getAttribute('href'), base);
      const match = url && categoryPath.exec(url.pathname);
      const name = label(link);
      if (!match || !name || /^(?:全部|更多|首页|主页)$/.test(name) || (hideShortDrama && name.includes('短剧'))) continue;
      const [, prefix, pageType, id] = match;
      if (prefix) hasVodLinks = true;
      else (pageType.toLowerCase() === 'type' ? shortTypes : shortShows).add(id);
      if (!categories.has(id)) categories.set(id, name);
    }
    const form = doc.querySelectorAll('form[action]').find(node =>
      node.querySelector('input[name="wd"]') && !/^post$/i.test(node.getAttribute('method') || ''));
    const action = sameSite(form?.getAttribute('action'), base);
    const searchPath = action && /^\/(?:vod)?search(?:\/[\w%-]*\.html|\/|\.html)?$/i.test(action.pathname)
      ? action.pathname : undefined;
    const result = {
      categories: [...categories].map(([id, name]) => ({ id, name })),
      short: !hasVodLinks && (shortTypes.size + shortShows.size > 0 || !!searchPath?.startsWith('/search')),
      typeOnly: new Set([...shortTypes].filter(id => !shortShows.has(id))),
      searchPath,
    };
    if (categories.size || searchPath) categoryCache.set(source, result);
    return result;
  }

  function navigation(source: MovieSourceRecord) {
    const cached = categoryCache.get(source);
    if (cached) return Promise.resolve(cached);
    const loading = loadingMenus.get(source);
    if (loading) return loading;
    const job = readNavigation(source).finally(() => loadingMenus.delete(source));
    loadingMenus.set(source, job);
    return job;
  }

  async function getCategories(source: MovieSourceRecord) {
    const { categories } = await navigation(source);
    if (!categories.length) throw new Error('影视网页没有返回可识别的 MacCMS 分类。');
    return categories;
  }

  const categoryUrl = (menu: Navigation, id: string, page = 1, filters?: MovieQuery['filters']) => {
    if (!/^\d+$/.test(id)) throw new Error('无效的 MacCMS 分类。');
    if (menu.short && menu.typeOnly.has(id) && !Object.values(filters ?? {}).some(Boolean)) {
      return resolveSourceHttpUrl('/type/' + id + (page > 1 ? '-' + page : '') + '.html', base);
    }
    const parts = Array<string>(12).fill('');
    parts[0] = id;
    parts[8] = page === 1 ? '' : String(page);
    for (const [key, slot] of Object.entries(slots)) {
      const value = filters?.[key];
      if (value && /^(?:[\w]|%[0-9a-f]{2})+$/i.test(value)) parts[slot] = value;
    }
    return resolveSourceHttpUrl((menu.short ? '/show/' : '/vodshow/') + parts.join('-') + '.html', base);
  };

  return {
    getCapabilities: source => ({
      catalog: supported, detail: supported, playback: supported,
      search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '订阅未启用搜索。' },
    }),
    getCategories,
    async getFilters(source, category) {
      const url = categoryUrl(await navigation(source), category);
      return readFilters(await load(url, source), url, category);
    },
    async getCatalog(source, query) {
      const category = query.categoryId || (await getCategories(source))[0].id;
      const page = pageOf(query);
      const menu = await navigation(source);
      const url = categoryUrl(menu, category, page, query.filters);
      const doc = await load(url, source);
      const items = readItems(source, doc, url);
      const next = categoryUrl(menu, category, page + 1, query.filters).pathname;
      const hasMore = items.length > 0 && doc.querySelectorAll('a[href]').some(link =>
        sameSite(link.getAttribute('href'), url)?.pathname === next);
      return { items, page, hasMore };
    },
    async search(source, query) {
      const keyword = query.keyword?.trim();
      if (!keyword) throw new Error('请输入搜索关键词。');
      const page = pageOf(query);
      const cache = searchCache.get(source) ?? new Map<string, URL>();
      const menu = page === 1 ? await navigation(source).catch(() => undefined) : undefined;
      const path = menu?.searchPath ?? (menu?.short ? '/search/' : '/vodsearch/') + '-------------.html';
      const url = page === 1 ? resolveSourceHttpUrl(path + '?wd=' + encodeURIComponent(keyword), base)
        : cache.get(JSON.stringify([keyword, page]));
      if (!url) throw new Error('请先加载前一页搜索结果。');
      const doc = await load(url, source);
      const items = readItems(source, doc, url);
      const nextKey = JSON.stringify([keyword, page + 1]);
      const nextLink = doc.querySelectorAll('a[href]').find(link =>
        /^(?:下一页|next)$/i.test(label(link)) || link.getAttribute('rel') === 'next');
      const next = sameSite(nextLink?.getAttribute('href'), url);
      const hasMore = items.length > 0 && !!next && next.href !== url.href && /^\/(?:vod)?search(?:\/[^/]*\.html|\/|\.html)?$/i.test(next.pathname) &&
        (!next.searchParams.has('wd') || next.searchParams.get('wd') === keyword);
      if (hasMore) cache.set(nextKey, next);
      else cache.delete(nextKey);
      if (cache.size > 32) {
        const first = cache.keys().next().value;
        if (first) cache.delete(first);
      }
      searchCache.set(source, cache);
      return { items, page, hasMore };
    },
    async getDetail(source, item) {
      if (!/^\d+$/.test(item.id)) throw new Error('无效的 MacCMS 影片 ID。');
      const linked = sameSite(item.detailUrl ?? undefined, base);
      const path = linked && detailPath.exec(linked.pathname)?.[1] === item.id ? linked.pathname
        : (categoryCache.get(source)?.short ? '/detail/' : '/voddetail/') + item.id + '.html';
      const url = resolveSourceHttpUrl(path, base);
      const doc = await load(url, source);
      const title = label(doc.querySelector('h1'));
      if (!title) throw new Error('影视网页没有返回影片详情。');
      const overview = label(doc.querySelector('.module-info-introduction-content, .vod_content, .sketch')) ||
        doc.querySelector('meta[name="description"]')?.getAttribute('content')?.trim() || item.remarks;
      const year = doc.querySelectorAll('.myui-content__detail a, .stui-content__detail a, .module-info-tag a')
        .map(label).find(value => /^(?:19|20)\d{2}$/.test(value));
      const cover = doc.querySelector('.myui-content__thumb img, .stui-content__thumb img, .module-info-poster img, .module-info-cover img');
      const episodes = readEpisodes(doc, url, item.id);
      return {
        ...item, title, overview, year: year ?? item.year, ...detailFields(doc),
        posterUrl: poster(cover, url) || webUrl(doc.querySelector('meta[property="og:image"]')?.getAttribute('content'), url)?.href || item.posterUrl,
        episodes: episodes.length ? episodes : embeddedPlaylist(doc.toString(),url.href),
      };
    },
    async getPlayback(source, episode) {
      if (/^mac-\d+-\d+$/.test(episode.id)) return legacyMacCms(base).getPlayback!(source,episode);
      const page = sameSite(episode.url, base);
      if (!page || episodeIdentity(page.pathname)?.id !== episode.id) throw new Error('无效的 MacCMS 分集。');
      const doc = await load(page, source);
      const media = pageMedia(doc, page.href);
      if (!media) throw new Error('该分集没有公布可在应用内播放的媒体地址。');
      return { url: media, headers: { Referer: page.href } };
    },
  };
}

/** An explicit subscription declaration can reuse the same webpage adapter. */
export function macCmsHtmlPort(source: MovieSourceRecord): CspPortAdapter | undefined {
  let config;
  try {
    config = JSON.parse(source.ext_json ?? 'null');
  } catch {
    return;
  }
  if (config?.protocol === 'maccms-html') {
    const address = config.url ?? config.host;
    const base = typeof address === 'string' ? webUrl(address) : null;
    if (base) return config.template === 'legacy' ? legacyMacCms(base) : makePort(base);
  }
  const host = typeof config === 'string' ? config : config?.host ?? config?.url ?? config?.defaultHost;
  const origin = typeof host === 'string' ? webUrl(host) : null;
  if (origin && origin.pathname === '/' && !origin.search && !origin.hash && !config?.protocol) {
    if (/^csp_(?:WexAi)?BoBo(?:Guard)?$/i.test(source.api.trim())) return legacyMacCms(origin);
    if (/^csp_(?:MacCmsHtml|MacCms|(?:WexAi)?DuBoKu|Libvio|FreeOk|Novipnoad|Auete|Nnyy|Zxzj|Hdmoli|Subaibai|Czzy|Czspp)(?:Guard)?$/i.test(source.api.trim())) {
      return makePort(origin, true);
    }
  }
  if (!config && /^csp_(?:WexAi)?DuBoKu(?:Guard)?$/i.test(source.api.trim())) {
    return makePort(resolveSourceHttpUrl('https://www.dbku.tv/'), true);
  }
}

