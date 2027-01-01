import { attachOperationAbort, checkSourceOperation, sourceOperation, sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import type { MovieSourceRecord } from '../../types/subscription';
import type { MovieFilterDefinition, MovieItem, MovieQuery, LegacyMovieCategoryKey } from '../../types/source-adapter';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';
import { readZipExt } from './zip-ext';
import { readMovieFields } from '../movie-identity';
import { resolveSourceHttpUrl } from '../source-http-url';
import { ikanbotPort } from './ikanbot-csp-port';
import { tuxiaobeiPort } from './tuxiaobei-csp-port';
import { hongguoPort } from './hongguo-csp-port';
import { hemaPort } from './hema-csp-port';
import { babybusPort } from './babybus-csp-port';
import { qingtingPort } from './qingting-csp-port';
import { cctvDramaApi, cctvLibraryApi } from '../cctv-drama-source';
import { cctvDramaPort, cctvLibraryPort } from './cctv-drama-port';

type Row = Record<string, unknown>;
const row = (value: unknown): Row =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {};
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : [];
const text = (value: unknown) => typeof value === 'string' || typeof value === 'number' ? String(value).trim() : '';
const pageOf = (query: MovieQuery) => Math.max(1, Math.floor(query.page || 1));
const supported = { status: 'supported' as const, reason: null };
const noSearch = { status: 'unsupported' as const, reason: '此站点未启用搜索。' };
const biliOrigin = 'https://www.bilibili.com/';
const doubanOrigin = 'https://m.douban.com/';

function webUrl(value: unknown) {
  const url = text(value).replace(/^\/\//, 'https://');
  return /^https?:\/\//i.test(url) ? url : null;
}

// Multiple menu entries can point at the same public API. Share list requests
// before applying the source ID, and keep playable URLs out of the cache.
const publicApi = 'api.bilibili.com';
const pendingLists = new Map<string, Promise<Row>>();
const recentLists = new Map<string, { expires: number; data: Row }>();
const waiting: (() => void)[] = [];
const scopes = new WeakMap<AbortSignal, number>();
let nextScope = 0;
function pendingKey(url: string, source: MovieSourceRecord) {
  const signal = sourceOperation(source)?.signal;
  if (!signal) return url;
  let id = scopes.get(signal);
  if (id === undefined) { id = ++nextScope; scopes.set(signal,id); }
  return url + '|' + id;
}
let running = 0;
let backoffUntil = 0;
let blockedStatus = 0;

function pausePublicApi(response: Response) {
  const retry = response.headers.get('Retry-After')?.trim() || '';
  const until = /^\d+$/.test(retry) ? Date.now() + Number(retry) * 1000 : Date.parse(retry);
  const deadline = Number.isFinite(until) && until > Date.now() ? until : Date.now() + 60000;
  if (deadline > backoffUntil) {
    blockedStatus = response.status;
    backoffUntil = deadline;
  }
}

async function publicRequest(url: URL, source: MovieSourceRecord): Promise<Row> {
  checkSourceOperation(source);
  if (running >= 2) await new Promise<void>((resolve,reject) => {
    let detach = () => {};
    const grant = () => { detach(); resolve(); };
    waiting.push(grant);
    detach = attachOperationAbort(sourceOperation(source)?.signal, () => {
      const index = waiting.indexOf(grant);
      if (index >= 0) { waiting.splice(index,1); reject(new Error('cancelled')); }
    });
  });
  else running++;
  try {
    checkSourceOperation(source);
    if (backoffUntil > Date.now()) {
      const seconds = Math.ceil((backoffUntil - Date.now()) / 1000);
      throw new Error(`站点限制请求 HTTP ${blockedStatus}，请 ${seconds} 秒后重试。`);
    }
    const response = await loadJson(url, biliOrigin, source);
    return row(response.data ?? response.result);
  } finally {
    const next = waiting.shift();
    if (next) next();
    else running--;
  }
}

async function loadJson(url: URL, referer: string, source: MovieSourceRecord): Promise<Row> {
  const { controller, dispose } = sourceRequestBudget(source, 12000);
  try {
    const response = await fetch(url.toString(), {
      signal: controller.signal, headers: { Accept: 'application/json', Referer: referer },
    });
    if (url.hostname === publicApi && (response.status === 412 || response.status === 429)) pausePublicApi(response);
    if (!response.ok) throw new Error(`${url.hostname} HTTP ${response.status}`);
    const body = await readBoundedSourceText(response,5 * 1024 * 1024,'影视源响应超过 5 MB。');
    checkSourceOperation(source);
    const result = row(JSON.parse(body));
    if (result.code != null && Number(result.code) !== 0) {
      throw new Error(text(result.message) || `接口返回错误 ${result.code}`);
    }
    return result;
  } finally {
    dispose();
  }
}

const douban: CspPortAdapter = {
  getCapabilities: () => ({
    catalog: supported, detail: supported, search: noSearch,
    playback: { status: 'unsupported', reason: '豆瓣仅提供影片资料，没有播放线路。' },
  }),
  getCategories: () => [{ id: 'movie', name: '电影' }, { id: 'series', name: '剧集' }],
  getFilters: (_, key) => [{
    id: 'collection', name: '榜单', options: [
      { label: '热门', value: '' },
      { label: key === 'series' ? '国产剧' : 'Top 250', value: 'rank' },
    ],
  }],
  async getCatalog(source, query) {
    const page = pageOf(query);
    const count = Math.min(50, Math.max(1, Math.floor(query.pageSize || 20)));
    const rank = query.filters?.collection === 'rank';
    const code = (query.categoryId ?? query.categoryKey) === 'series' ? (rank ? 'tv_domestic' : 'tv_hot')
      : (rank ? 'movie_top250' : 'movie_hot_gaia');
    const url = new URL(`rexxar/api/v2/subject_collection/${code}/items`, doubanOrigin);
    url.searchParams.set('start', String((page - 1) * count));
    url.searchParams.set('count', String(count));
    const result = await loadJson(url, doubanOrigin, source);
    const items = rows(result.subject_collection_items ?? result.items).flatMap(item => {
      const id = text(item.id);
      const title = text(item.title);
      if (!id || !title) return [];
      return [{
        id, title, sourceId: source.id, sourceKey: source.site_key,
        posterUrl: webUrl(row(item.cover).url ?? row(item.pic).large ?? row(item.pic).normal),
        year: text(item.year) || null, detailUrl: webUrl(item.url),
        remarks: text(item.description) || text(item.card_subtitle) || text(item.info) || null,
      }];
    });
    return { items, page, hasMore: items.length > 0 && (result.total == null
      ? items.length >= count : page * count < Number(result.total)) };
  },
  async getDetail(_, item) {
    return { ...item, overview: item.remarks, episodes: [] };
  },
};

type BiliMenu = {
  topics: { value: string; label: string }[];
  filters: Record<string, MovieFilterDefinition[]>;
};

const menus = new SourceCache<BiliMenu>();
const popularId = 'bili-popular';
const biliSeriesTopics = [
  { value: 'bili-tv', label: '电视剧', seasonType: '5' },
  { value: 'bili-movies', label: '电影', seasonType: '2' },
  { value: 'bili-documentaries', label: '纪录片', seasonType: '3' },
];
const biliSeriesSort: MovieFilterDefinition = {
  id: 'order', name: '排序',
  options: [{ value: '', label: '默认' }, { value: '2', label: '播放量' }, { value: '4', label: '评分' }],
};
const biliSeasonAccess: MovieFilterDefinition = {
  id: 'season_status', name: '观看条件',
  options: [{ value: '', label: '全部' }, { value: '1', label: '免费' }],
};
const keywordByTab: Record<LegacyMovieCategoryKey, string> = {
  movie: '电影解说', series: '电视剧解说', anime: '动漫解说', 'east-asia': '日韩电影', western: '欧美电影',
};

function defaultKeyword(site: MovieSourceRecord) {
  const key = site.site_key;
  if (/小学|初中|高中|少儿/.test(key)) return key;
  if (key === 'bilixiqu') return '戏曲';
  if (key === 'biliych') return '演唱会';
  return '纪录片';
}

async function getBiliMenu(source: MovieSourceRecord): Promise<BiliMenu> {
  const cached = menus.get(source);
  if (cached) return cached;
  const generalBili = source.site_key.toLowerCase() === 'bilibili';
  const seasonFilters = Object.fromEntries(biliSeriesTopics.map(topic =>
    [topic.value, topic.value === 'bili-tv' ? [biliSeriesSort, biliSeasonAccess] : [biliSeriesSort]]));
  const fallback = () => ({
    topics: [{ value: defaultKeyword(source), label: defaultKeyword(source) }, ...(generalBili ? biliSeriesTopics : [])],
    filters: generalBili ? seasonFilters : {},
  });
  try {
    const ext = JSON.parse(source.ext_json || 'null');
    if (ext == null && /^csp_biliys(?:guard)?$/i.test(source.api.trim())) {
      const menu = {
        topics: [{ value: popularId, label: '热门' }, ...biliSeriesTopics],
        filters: seasonFilters,
      };
      menus.set(source, menu);
      return menu;
    }
    const endpoint = webUrl(typeof ext === 'string' ? ext : row(ext).json ?? row(ext).url);
    const attachment = endpoint ? readZipExt(source, endpoint) : undefined;
    const config = attachment !== undefined ? row(JSON.parse(attachment))
      : endpoint ? await loadJson(new URL(endpoint), biliOrigin, source) : row(ext);
    const topics = rows(config.class ?? config.classes).map(entry => ({
      value: text(entry.type_id ?? entry.id), label: text(entry.type_name ?? entry.name),
    })).filter(option => option.value && option.label && option.value !== 'peizhi' && !option.label.includes('配置'));
    if (!topics.length) return fallback();

    const sourceFilters = row(config.filters);
    const filters = Object.fromEntries(topics.map(({ value }) => [
      value,
      rows(sourceFilters[value]).flatMap(group => {
        const id = text(group.key);
        if (id !== 'tid' && id !== 'order' && id !== 'duration') return [];
        const options = rows(group.value).flatMap(option => {
          const label = text(option.n);
          return label && option.v != null ? [{ label, value: text(option.v) }] : [];
        });
        return options.length ? [{ id, name: text(group.name) || id, options }] : [];
      }),
    ]));
    const menu = generalBili
      ? { topics: [...topics.filter(topic => !biliSeriesTopics.some(season => season.value === topic.value)), ...biliSeriesTopics],
        filters: { ...filters, ...seasonFilters } }
      : { topics, filters };
    menus.set(source, menu);
    return menu;
  } catch {
    checkSourceOperation(source);
    // Use a site-specific topic when an optional category document is offline.
    return fallback();
  }
}

async function biliData(path: string, params: Record<string, string>, source: MovieSourceRecord) {
  checkSourceOperation(source);
  const url = resolveSourceHttpUrl('/' + path, 'https://api.bilibili.com/');
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  if (path.endsWith('/playurl')) return publicRequest(url, source);
  const key = url.href;
  const now = Date.now();
  for (const [name, item] of recentLists) if (item.expires <= now) recentLists.delete(name);
  const cached = recentLists.get(key);
  if (cached) return cached.data;
  const scopedKey = pendingKey(key, source);
  const pending = pendingLists.get(scopedKey);
  if (pending) return pending;
  const request = publicRequest(url, source).then(data => {
    checkSourceOperation(source);
    if (recentLists.size >= 12) {
      const first = recentLists.keys().next();
      if (!first.done) recentLists.delete(first.value);
    }
    recentLists.set(key, { data, expires: Date.now() + 15000 });
    return data;
  }).finally(() => pendingLists.delete(scopedKey));
  pendingLists.set(scopedKey, request);
  return request;
}

const seriesCatalog = new SourceCache<Map<string, MovieItem>>(24);
const videoSearchTerms = new SourceCache<Set<string>>(24);

function biliSeasonItems(source: MovieSourceRecord, results: unknown): MovieItem[] {
  const items = rows(results).flatMap(season => {
    const seasonId = text(season.season_id);
    const title = text(season.title).replace(/<[^>]*>/g, '').replace(/&amp;/g, '&').trim();
    if (!/^\d+$/.test(seasonId) || !title) return [];
    return [{
      id: 'ss' + seasonId, title, sourceId: source.id, sourceKey: source.site_key, year: null,
      posterUrl: webUrl(season.cover), detailUrl: biliOrigin + 'bangumi/play/ss' + seasonId,
      remarks: text(season.index_show) || null,
    }];
  });
  const catalog = seriesCatalog.get(source) ?? new Map<string, MovieItem>();
  for (const item of items) {
    catalog.delete(item.id);
    catalog.set(item.id, item);
  }
  while (catalog.size > 300) catalog.delete(catalog.keys().next().value!);
  seriesCatalog.set(source, catalog);
  return items;
}

async function biliSeasonDetail(source: MovieSourceRecord, item: MovieItem) {
  const data = await biliData('pgc/view/web/season', { season_id: item.id.slice(2) }, source);
  const episodes = rows(data.episodes).flatMap(episode => {
    const epId = text(episode.id);
    if (!/^\d+$/.test(epId) || Number(episode.status) !== 2 || Number(row(episode.rights).area_limit) !== 0) return [];
    const number = text(episode.title);
    const subtitle = text(episode.long_title);
    const label = /^\d+$/.test(number) ? '第' + number + '集' : number;
    const id = 'ep' + epId;
    return [{
      id, name: [label, subtitle].filter(Boolean).join(' · ') || '正片',
      lineId: 'bili-series', lineName: '哔哩哔哩', url: biliOrigin + 'bangumi/play/' + id,
    }];
  });
  return {
    ...item, ...readMovieFields({
      actors: text(data.actors).split(/\r?\n/),
      director: text(data.staff).match(/(?:^|\n)导演[：:]([^\r\n]+)/)?.[1],
      area: rows(data.areas).map(area => text(area.name)).filter(Boolean).join(' / '),
      genres: data.styles, vod_score: row(data.rating).score,
      remarks: row(data.new_ep).desc,
    }), title: text(data.title) || item.title, overview: text(data.evaluate) || item.remarks,
    posterUrl: webUrl(data.cover) || item.posterUrl,
    year: text(row(data.publish).pub_time).match(/^\d{4}/)?.[0] ?? item.year, episodes,
  };
}

function biliItems(source: MovieSourceRecord, results: unknown): MovieItem[] {
  return rows(results).flatMap(item => {
    const id = text(item.bvid);
    const title = text(item.title).replace(/<[^>]+>/g, '').replace(/&amp;/g, '&');
    if (!id || !title) return [];
    return [{
      sourceId: source.id, sourceKey: source.site_key, id, title,
      year: null, posterUrl: webUrl(item.pic), detailUrl: null,
      remarks: text(item.author ?? row(item.owner).name) || text(item.description ?? item.desc) || null,
    }];
  });
}

async function biliSearch(source: MovieSourceRecord, keyword: string, page: number, filters: Record<string, string> = {}) {
  if (!keyword.trim()) throw new Error('请输入搜索关键词。');
  const data = await biliData('x/web-interface/search/type', {
    search_type: 'video', keyword: keyword.trim(), page: String(page), ...filters,
  }, source);
  const items = biliItems(source, data.result);
  return { page, items, hasMore: items.length > 0 && page < Number(data.numPages) };
}

const bili: CspPortAdapter = {
  getCapabilities: source => ({
    catalog: supported, detail: supported, playback: supported,
    search: source.searchable === 1 ? supported : noSearch,
  }),
  async getCategories(source) {
    const { topics } = await getBiliMenu(source);
    return topics.map(({ value, label }) => ({ id: value, name: label }));
  },
  async getFilters(source, categoryId) {
    const { filters } = await getBiliMenu(source);
    return Object.hasOwn(filters, categoryId) ? filters[categoryId] : [];
  },
  async getCatalog(source, query) {
    const { topics, filters } = await getBiliMenu(source);
    const page = pageOf(query);
    const hasPopularMenu = topics.some(topic => topic.value === popularId);
    const hasSeriesMenu = hasPopularMenu || source.site_key.toLowerCase() === 'bilibili';
    const category = query.categoryId || query.filters?.topic ||
      (query.categoryKey === 'series' && hasSeriesMenu ? 'bili-tv' :
        query.categoryKey ? keywordByTab[query.categoryKey] : topics[0].value);
    const seasonTopic = hasSeriesMenu && biliSeriesTopics.find(topic => topic.value === category);
    if (seasonTopic) {
      const size = Math.min(30, Math.max(1, Math.floor(query.pageSize || 20)));
      const params: Record<string, string> = {
        season_type: seasonTopic.seasonType, type: '1', page: String(page), pagesize: String(size),
      };
      const order = query.filters?.order;
      if (order === '2' || order === '4') params.order = order;
      if (category === 'bili-tv' && query.filters?.season_status === '1') params.season_status = '1';
      const data = await biliData('pgc/season/index/result', params, source);
      const items = biliSeasonItems(source, data.list);
      return { items, page, hasMore: items.length > 0 && Number(data.has_next) === 1 };
    }
    if (category === popularId && hasPopularMenu) {
      const size = Math.min(50, Math.max(1, Math.floor(query.pageSize || 20)));
      const data = await biliData('x/web-interface/popular', { pn: String(page), ps: String(size) }, source);
      const items = biliItems(source, data.list);
      return { items, page, hasMore: items.length > 0 && data.no_more === false };
    }
    const groups = Object.hasOwn(filters, category) ? filters[category] : [];
    let keyword = category;
    const params: Record<string, string> = {};
    for (const { id, options } of groups) {
      const value = query.filters?.[id];
      if (!value || value === '0' || !options.some(option => option.value === value)) continue;
      if (id === 'tid') keyword = value;
      else params[id] = value;
    }
    return biliSearch(source, keyword, page, params);
  },
  async search(source, query) {
    const keyword = query.keyword?.trim() || '';
    const page = pageOf(query);
    const seriesSource = source.site_key.toLowerCase() === 'bilibili' ||
      (/^csp_biliys(?:guard)?$/i.test(source.api) && (!source.ext_json || source.ext_json === 'null'));
    if (!seriesSource || !keyword) return biliSearch(source, keyword, page);
    const normalized = keyword.normalize('NFKC').toLowerCase();
    const terms = videoSearchTerms.get(source) ?? new Set<string>();
    if (page > 1 && terms.has(normalized)) return biliSearch(source, keyword, page);
    if (page === 1) terms.delete(normalized);
    const known = page === 1 ? Array.from(seriesCatalog.get(source)?.values() ?? [])
      .filter(item => item.title.normalize('NFKC').toLowerCase() === normalized) : [];
    if (known.length) return { items: known, page, hasMore: false };
    const result = await biliData('x/web-interface/search/type', {
      search_type: 'media_ft', keyword, page: String(page),
    }, source);
    const items = biliSeasonItems(source, result.result);
    if (items.length || page > 1) return { items, page, hasMore: page < Number(result.numPages) };
    terms.add(normalized);
    if (terms.size > 32) terms.delete(terms.values().next().value!);
    videoSearchTerms.set(source, terms);
    return biliSearch(source, keyword, page);
  },
  async getDetail(source, item) {
    if (/^ss\d+$/.test(item.id)) return biliSeasonDetail(source, item);
    const data = await biliData('x/web-interface/view', { bvid: item.id }, source);
    const episodes = rows(data.pages).flatMap((part, index) => {
      const cid = text(part.cid);
      if (!/^\d+$/.test(cid)) return [];
      return [{ id: cid, name: text(part.part) || `P${index + 1}`, lineId: 'bili',
        lineName: '哔哩哔哩', url: item.id + ':' + cid }];
    });
    return { ...item, sourceId: source.id, title: text(data.title) || item.title,
      overview: text(data.desc) || item.remarks, posterUrl: webUrl(data.pic) || item.posterUrl, episodes };
  },
  async getPlayback(source, episode) {
    if (episode.lineId === 'bili-series') {
      if (!/^ep\d+$/.test(episode.id) || episode.url !== biliOrigin + 'bangumi/play/' + episode.id) {
        throw new Error('无效的哔哩哔哩剧集网页。');
      }
      const data = await biliData('pgc/player/web/playurl', { ep_id: episode.id.slice(2), qn: '64', fnval: '1' }, source);
      if (Number(data.is_drm || 0) || Number(data.is_preview || 0) || Number(data.error_code || 0)) {
        throw new Error('该集未开放完整的普通媒体播放。');
      }
      const parts = rows(data.durl);
      const media = parts.length === 1 && webUrl(parts[0].url);
      if (!media) throw new Error('哔哩哔哩没有返回可在应用内播放的完整单段地址。');
      return { url: media, headers: { Referer: biliOrigin } };
    }
    const [bvid, cid] = episode.url.split(':');
    if (!/^BV[a-zA-Z0-9]+$/.test(bvid) || !/^\d+$/.test(cid)) throw new Error('无效的视频分集。');
    const data = await biliData('x/player/playurl', { bvid, cid, qn: '64', fnval: '1', platform: 'html5' }, source);
    const list = rows(data.durl);
    const url = webUrl(list[0]?.url);
    if (!url || list.length !== 1) throw new Error('此视频没有可直接播放的单段地址。');
    return { url, headers: { Referer: biliOrigin } };
  },
};

export function publicPort(source: MovieSourceRecord): CspPortAdapter | undefined {
  if (source.site_type !== 3) return;
  switch (source.api.trim().toLowerCase()) {
    case cctvDramaApi.toLowerCase(): return cctvDramaPort;
    case cctvLibraryApi.toLowerCase(): return cctvLibraryPort;
    case 'csp_manjuaihemaguard': return hemaPort;
    case 'csp_manjuaihongguoguard': return hongguoPort;
    case 'csp_ikanbot':
    case 'csp_ainewikanbot':
    case 'csp_ainewikanbotguard':
    case 'csp_wexaiikanbot':
    case 'csp_wexaiikanbotguard': return ikanbotPort;
    case 'csp_childrenaitutuguard':
    case 'csp_tuxiaobei': return tuxiaobeiPort;
    case 'csp_childrenaibaobaoguard': return babybusPort;
    case 'csp_musicaiqingtingguard': return qingtingPort;
    case 'csp_newdoubanguard':
    case 'csp_newdouban': return douban;
    case 'csp_biliguard':
    case 'csp_biliysguard':
    case 'csp_bili':
    case 'csp_biliys': return bili;
  }
}
