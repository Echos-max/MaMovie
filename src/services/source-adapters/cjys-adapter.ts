import type { MovieSourceRecord } from '../../types/subscription';
import type {
  MovieDetail,
  MovieEpisode,
  MovieItem,
  MovieListResult,
  MovieQuery,
  MovieSourceAdapter,
  MovieCategory,
  MovieCategoryId,
  MovieFilterDefinition,
  PlaybackResult,
  SourceCapabilities,
} from '../../types/source-adapter';

import { cjysClient } from './cjys-client';
import {
  parseCjysDetail,
  parseCjysList,
  parseCjysPlayer,
  parseCjysCategories,
  resolveCjysUrl,
} from './cjys-parser';

const CATEGORY_IDS = new Set([
  '1',
  '15',
  '30',
  '47',
  '24',
  '63',
]);

const CATEGORY_ID_BY_KEY: Record<string, string> = {
  movie: '1',
  series: '15',
  anime: '30',
  'east-asia': '1',
  western: '1',
};

let categoryMenu: { expires: number; values: MovieCategory[] } | undefined;

const EAST_ASIA_AREAS = ['日本', '韩国'];
const WESTERN_AREAS = ['美国', '英国', '法国', '德国'];

const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 60;

const PLAYBACK_USER_AGENT =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ' +
  'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 ' +
  'Mobile/15E148 Safari/604.1';

function isCjysSource(source: MovieSourceRecord): boolean {
  return (
    (source.api_kind === 'python' ||
      source.api_kind === 'external-code') &&
    source.api.trim().replace(/\\/g, '/') === './py/初见影视.py'
  );
}

function normalizePage(value: number | undefined): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.floor(value ?? 1));
}

function normalizePageSize(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_PAGE_SIZE;

  return Math.max(
    1,
    Math.min(MAX_PAGE_SIZE, Math.floor(value ?? DEFAULT_PAGE_SIZE)),
  );
}

function encodeSegment(value: string | undefined): string {
  return encodeURIComponent(value?.trim() ?? '');
}

function buildCategoryPath(query: MovieQuery): string {
  const categoryId =
    query.categoryId?.trim() ||
    (query.categoryKey ? CATEGORY_ID_BY_KEY[query.categoryKey] : '1');

  if (!CATEGORY_IDS.has(categoryId) && !categoryMenu?.values.some(value => value.id === categoryId)) {
    throw new Error(`初见影视暂不支持此分类：${categoryId}`);
  }

  const filters = query.filters ?? {};
  const segments = Array<string>(12).fill('');

  segments[0] = categoryId;
  segments[1] = encodeSegment(filters.area);
  segments[2] = encodeSegment(filters.by || 'time');
  segments[3] = encodeSegment(filters.class);
  segments[4] = encodeSegment(filters.lang);
  segments[5] = encodeSegment(filters.letter);
  segments[8] = String(normalizePage(query.page));
  segments[11] = encodeSegment(filters.year);

  return `/vodshow/${segments.join('-')}.html`;
}

function buildSearchPath(query: MovieQuery): string {
  const keyword = query.keyword?.trim();

  if (!keyword) {
    throw new Error('请输入搜索关键词。');
  }

  const segments = Array<string>(14).fill('');

  segments[0] = encodeSegment(keyword);
  segments[10] = String(normalizePage(query.page));

  return `/vodsearch/${segments.join('-')}.html`;
}

function toMovieItem(
  source: MovieSourceRecord,
  item: ReturnType<typeof parseCjysList>[number],
): MovieItem {
  return {
    id: item.id,
    sourceId: source.id,
    sourceKey: source.site_key,
    title: item.title,
    posterUrl: item.posterUrl,
    detailUrl: item.detailUrl,
    year: item.year,
    remarks: item.remarks,
  };
}

function createListResult(
  source: MovieSourceRecord,
  html: string,
  page: number,
  pageSize: number,
): MovieListResult {
  const parsed = parseCjysList(html, cjysClient.origin);
  const items = parsed.map((item) => toMovieItem(source, item));

  return {
    items,
    page,
    hasMore: items.length >= pageSize,
  };
}

function readString(
  record: Record<string, unknown>,
  keys: string[],
): string | null {
  for (const key of keys) {
    const value = record[key];

    if (typeof value === 'string' && value.trim()) {
      return value.trim();
    }

    if (typeof value === 'number' && Number.isFinite(value)) {
      return String(value);
    }
  }

  return null;
}

function collectSuggestItems(
  value: unknown,
  output: Record<string, unknown>[],
  depth = 0,
): void {
  if (depth > 6 || output.length >= 100) return;

  if (Array.isArray(value)) {
    for (const item of value) {
      collectSuggestItems(item, output, depth + 1);
    }
    return;
  }

  if (!value || typeof value !== 'object') return;

  const record = value as Record<string, unknown>;

  const id = readString(record, ['id', 'vod_id', 'vodId']);
  const title = readString(record, ['name', 'vod_name', 'title']);

  if (id && title) {
    output.push(record);
    return;
  }

  for (const child of Object.values(record)) {
    collectSuggestItems(child, output, depth + 1);
  }
}

function parseSuggestResponse(
  source: MovieSourceRecord,
  responseText: string,
): MovieItem[] {
  try {
    const payload: unknown = JSON.parse(responseText);
    const records: Record<string, unknown>[] = [];

    collectSuggestItems(payload, records);

    const results = new Map<string, MovieItem>();

    for (const record of records) {
      const id = readString(record, ['id', 'vod_id', 'vodId']);
      const title = readString(record, ['name', 'vod_name', 'title']);

      if (!id || !title) continue;

      const rawUrl = readString(record, ['url', 'vod_url', 'detail_url']);
      const detailUrl = rawUrl
        ? resolveCjysUrl(rawUrl, cjysClient.origin)
        : resolveCjysUrl(`/voddetail/${id}.html`, cjysClient.origin);

      if (!detailUrl || !/\/voddetail\/[^/?#]+\.html/i.test(detailUrl)) {
        continue;
      }

      const posterRaw = readString(record, [
        'pic',
        'vod_pic',
        'cover',
        'poster',
      ]);

      results.set(id, {
        id,
        sourceId: source.id,
        sourceKey: source.site_key,
        title,
        posterUrl: resolveCjysUrl(posterRaw, cjysClient.origin),
        detailUrl,
        year: null,
        remarks: readString(record, [
          'remarks',
          'vod_remarks',
          'note',
        ]),
      });
    }

    return Array.from(results.values());
  } catch {
    return parseCjysList(responseText, cjysClient.origin)
      .map((item) => toMovieItem(source, item));
  }
}

async function searchMovies(
  source: MovieSourceRecord,
  query: MovieQuery,
): Promise<MovieListResult> {
  const keyword = query.keyword?.trim();

  if (!keyword) {
    throw new Error('请输入搜索关键词。');
  }

  const page = normalizePage(query.page);
  const pageSize = normalizePageSize(query.pageSize);

  const html = await cjysClient.getHtml(buildSearchPath(query));

  let items = parseCjysList(html, cjysClient.origin)
    .map((item) => toMovieItem(source, item));

  if (page === 1 && items.length === 0) {
    const suggestUrl =
      `/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(keyword)}&limit=30`;

    const suggestResponse = await cjysClient.getHtml(suggestUrl);

    items = parseSuggestResponse(source, suggestResponse);
  }

  return {
    items,
    page,
    hasMore: items.length >= pageSize,
  };
}

async function getCategories(source: MovieSourceRecord): Promise<MovieCategory[]> {
  if (!isCjysSource(source)) return [];
  if (categoryMenu && categoryMenu.expires > Date.now()) return categoryMenu.values;
  const html = await cjysClient.getHtml('/');
  const values = parseCjysCategories(html, cjysClient.origin);
  // A source with no visible navigation still has a home catalog; do not invent tabs.
  categoryMenu = { expires: Date.now()+300000, values };
  return values;
}

function getFilters(
  source: MovieSourceRecord,
  categoryId: MovieCategoryId,
): MovieFilterDefinition[] {
  if (!isCjysSource(source)) return [];

  const regionAreas =
    categoryId === 'east-asia'
      ? EAST_ASIA_AREAS
      : categoryId === 'western'
        ? WESTERN_AREAS
        : [
            '中国大陆',
            '中国香港',
            '中国台湾',
            '日本',
            '韩国',
            '美国',
            '英国',
            '法国',
            '德国',
          ];

  const currentYear = new Date().getFullYear();

  return [
    {
      id: 'area',
      name: '地区',
      options: [
        { value: '', label: '全部' },
        ...regionAreas.map((area) => ({ value: area, label: area })),
      ],
    },
    {
      id: 'year',
      name: '年份',
      options: [
        { value: '', label: '全部' },
        ...Array.from({ length: 15 }, (_, index) => {
          const year = String(currentYear - index);
          return { value: year, label: year };
        }),
      ],
    },
    {
      id: 'lang',
      name: '语言',
      options: [
        { value: '', label: '全部' },
        { value: '国语', label: '国语' },
        { value: '英语', label: '英语' },
        { value: '粤语', label: '粤语' },
        { value: '日语', label: '日语' },
        { value: '韩语', label: '韩语' },
      ],
    },
    {
      id: 'by',
      name: '排序',
      options: [
        { value: 'time', label: '时间' },
        { value: 'hits', label: '人气' },
        { value: 'score', label: '评分' },
      ],
    },
  ];
}

async function getCatalog(
  source: MovieSourceRecord,
  query: MovieQuery,
): Promise<MovieListResult> {
  const page = normalizePage(query.page);
  const pageSize = normalizePageSize(query.pageSize);

  const categoryKey = query.categoryKey;
  const requestedArea = query.filters?.area?.trim();

  const areas =
    requestedArea
      ? [requestedArea]
      : categoryKey === 'east-asia'
        ? EAST_ASIA_AREAS
        : categoryKey === 'western'
          ? WESTERN_AREAS
          : [undefined];

  const merged = new Map<string, MovieItem>();
  let hasMore = false;

  for (const area of areas) {
    const filters = { ...(query.filters ?? {}) };

    if (area) {
      filters.area = area;
    }

    const currentQuery: MovieQuery = {
      ...query,
      categoryId:
        query.categoryId?.trim() ||
        (categoryKey ? CATEGORY_ID_BY_KEY[categoryKey] : '1'),
      filters,
    };

    const html = await cjysClient.getHtml(
      buildCategoryPath(currentQuery),
    );

    const result = createListResult(
      source,
      html,
      page,
      pageSize,
    );

    hasMore = hasMore || result.hasMore;

    for (const item of result.items) {
      merged.set(`${item.sourceId}:${item.id}`, item);
    }
  }

  const items = Array.from(merged.values());

  return {
    items: items.slice(0, pageSize),
    page,
    hasMore: hasMore || items.length > pageSize,
  };
}

async function getDetail(
  source: MovieSourceRecord,
  item: MovieItem,
): Promise<MovieDetail> {
  if (item.sourceId !== source.id) {
    throw new Error('影片与当前片源不匹配。');
  }

  const detailUrl = item.detailUrl ||
    resolveCjysUrl(`/voddetail/${item.id}.html`, cjysClient.origin);

  if (!detailUrl) {
    throw new Error('影片详情地址无效。');
  }

  const html = await cjysClient.getHtml(detailUrl);
  const detail = parseCjysDetail(html, detailUrl, cjysClient.origin);

  if (!detail) {
    throw new Error('无法解析初见影视影片详情。');
  }

  const episodes: MovieEpisode[] = detail.episodes.map((episode) => ({
    id: episode.id,
    name: episode.name,
    url: episode.url,
    lineId: episode.lineId,
    lineName: episode.lineName,
  }));

  return {
    id: detail.id,
    sourceId: source.id,
    sourceKey: source.site_key,
    title: detail.title,
    posterUrl: detail.posterUrl,
    overview: detail.overview,
    year: detail.year,
    episodes,
  };
}

async function getPlayback(
  source: MovieSourceRecord,
  episode: MovieEpisode,
): Promise<PlaybackResult> {
  if (!episode.url || episode.url.trim() !== episode.url) {
    throw new Error('播放地址无效。');
  }

  const playUrl = resolveCjysUrl(episode.url, cjysClient.origin);

  if (!playUrl) {
    throw new Error('播放页面地址无效。');
  }

  const html = await cjysClient.getHtml(playUrl);
  const player = parseCjysPlayer(html);

  if (!player) {
    throw new Error('未能从初见影视播放页面读取播放器配置。');
  }

  const resolvedMediaUrl = resolveCjysUrl(
    player.url,
    cjysClient.origin,
  );

  if (!resolvedMediaUrl) {
    throw new Error('播放器返回的视频地址无效。');
  }

  let mediaUrl: URL;

  try {
    mediaUrl = new URL(resolvedMediaUrl);
  } catch {
    throw new Error('播放器返回的视频地址无效。');
  }

  if (mediaUrl.protocol !== 'https:' && mediaUrl.protocol !== 'http:') {
    throw new Error('播放器返回了不受支持的视频协议。');
  }

  const pathname = mediaUrl.pathname.toLowerCase();
  const supportedMedia = /\.(m3u8|mp4|m4v|mov|ts)$/i.test(pathname);

  if (!supportedMedia) {
    throw new Error(
      '当前播放线路返回的不是直接视频地址，暂不支持调用外部解析服务。',
    );
  }

  return {
    url: mediaUrl.toString(),
    headers: {
      Referer: `${cjysClient.origin}/`,
      'User-Agent': PLAYBACK_USER_AGENT,
    },
  };
}

export const cjysAdapter: MovieSourceAdapter = {
  id: 'cjys',

  supports(source) {
    return isCjysSource(source);
  },

  getCapabilities(source): SourceCapabilities {
    if (!isCjysSource(source)) {
      const unavailable = {
        status: 'unsupported' as const,
        reason: '当前片源不是初见影视。',
      };

      return {
        catalog: unavailable,
        search: unavailable,
        detail: unavailable,
        playback: unavailable,
      };
    }

    const supported = {
      status: 'supported' as const,
      reason: null,
    };

    return {
      catalog: supported,
      search: supported,
      detail: supported,
      playback: supported,
    };
  },

  getCategories,
  getFilters,
  getCatalog,
  search: searchMovies,
  getDetail,
  getPlayback,
};