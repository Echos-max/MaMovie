import { forwardedSiteHeaders, requestT4 } from './t4-request';
import { mediaResult, playbackPayload } from './playback-payload';
import { sourceCategories, categoryAliases } from './source-categories';
import { spiderFilters } from './spider-filters';
import { SourceCache } from './source-cache';
import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import { parse } from 'node-html-parser';
import { readMovieAliases, readMovieFields } from '../movie-identity';
import type {
  MovieCategory,
  MovieCategoryId,
  MovieDetail,
  MovieEpisode,
  MovieFilterDefinition,
  MovieItem,
  MovieListResult,
  MovieQuery,
  MovieSourceAdapter,
  PlaybackResult,
  SourceCapabilities,
} from '../../types/source-adapter';

type JsonRecord = Record<string, unknown>;
type TvBoxCategory = { id: string; name: string };

const REQUEST_TIMEOUT_MS = 20_000;
const MAX_RESPONSE_SIZE = 12 * 1024 * 1024;
const DEFAULT_PAGE_SIZE = 24;
const MAX_PAGE_SIZE = 100;
const CATEGORY_CACHE_TTL_MS = 5 * 60 * 1000;

const DEFAULT_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'User-Agent':
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
};

const FILTER_OPTIONS: Record<string, { name: string; values: string[] }> = {
  area: {
    name: '地区',
    values: [
      '中国大陆', '中国香港', '中国台湾', '日本', '韩国', '美国',
      '英国', '法国', '德国', '泰国', '印度', '其他',
    ],
  },
  year: {
    name: '年份',
    values: Array.from({ length: 30 }, (_, index) =>
      String(new Date().getFullYear() - index),
    ),
  },
  lang: {
    name: '语言',
    values: ['国语', '英语', '粤语', '日语', '韩语', '法语', '德语'],
  },
  letter: {
    name: '字母',
    values: ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z'],
  },
  by: {
    name: '排序',
    values: ['time', 'hits', 'score'],
  },
};

const categoryCache = new SourceCache<
  { filters: unknown; expiresAt: number; categories: TvBoxCategory[]; semanticIds: Map<MovieCategoryId, string>; homeItems: JsonRecord[] }
>();

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function getHttpSiteType(source: MovieSourceRecord): 0 | 1 | 2 | 4 {
  // `null` historically behaved as the standard JSON API in MarcoMovie.
  // Keep that behavior for existing subscriptions while honoring explicit
  // TVBox type values. XML endpoint paths can still be detected when a
  // configuration omits its numeric type.
  if (source.site_type === 0 || source.site_type === 2 || source.site_type === 4) {
    return source.site_type;
  }
  if (source.site_type === null && /(?:\/at\/xml\/?|\.xml)(?:$|[?#])/i.test(source.api)) {
    return 0;
  }
  return 1;
}

function standardT4(source: MovieSourceRecord) {
  return getHttpSiteType(source) === 4 && sourceRaw(source).t4Mode !== 'legacy';
}

function getSourceExtText(source: MovieSourceRecord): string | null {
  const parsed = parseJson(source.ext_json);
  const raw = sourceRaw(source);
  const value = parsed ?? raw.ext;
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value);
  } catch {
    return null;
  }
}

function encodeBase64Utf8(value: string): string {
  const binary = encodeURIComponent(value).replace(/%([0-9A-F]{2})/g, (_match, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  );
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let output = '';
  for (let index = 0; index < binary.length; index += 3) {
    const first = binary.charCodeAt(index);
    const hasSecond = index + 1 < binary.length;
    const hasThird = index + 2 < binary.length;
    const second = hasSecond ? binary.charCodeAt(index + 1) : 0;
    const third = hasThird ? binary.charCodeAt(index + 2) : 0;
    output += alphabet[first >> 2];
    output += alphabet[((first & 3) << 4) | (second >> 4)];
    output += hasSecond
      ? alphabet[((second & 15) << 2) | (third >> 6)]
      : '=';
    output += hasThird ? alphabet[third & 63] : '=';
  }
  return output;
}

function readXmlText(element: ReturnType<typeof parse>, selector: string): string | null {
  const value = element.querySelector(selector)?.textContent?.trim();
  return value || null;
}

function parseXmlPayload(input: string): unknown {
  const xml = input.replace(/^\uFEFF/, '').trim();
  if (!xml || !/^<(?:\?xml\b|rss\b)/i.test(xml)) {
    throw new Error('XML API 返回内容不是有效的 RSS/XML 点播数据。');
  }
  // The API only needs ordinary RSS XML. Reject DTD/entity declarations
  // instead of attempting to expand them in a mobile client.
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) {
    throw new Error('XML API 包含不允许的 DTD/ENTITY 声明。');
  }

  // node-html-parser treats an XML CDATA wrapper as literal text.
  const document = parse(xml.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, body: string) =>
    body.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  ));
  const listNode = document.querySelector('list');
  if (!listNode) {
    throw new Error('XML API 响应缺少 <list> 节点。');
  }

  const classes = document.querySelectorAll('class > ty').map((element) => ({
    type_id: element.getAttribute('id') ?? '',
    type_name: element.textContent.trim(),
  })).filter((item) => item.type_id && item.type_name);

  const videos = listNode.querySelectorAll('video').map((video) => {
    const record: JsonRecord = {
      vod_id: readXmlText(video, 'id'),
      vod_name: readXmlText(video, 'name'),
      vod_sub: readXmlText(video, 'subname') ?? readXmlText(video, 'alias'),
      vod_pic: readXmlText(video, 'pic'),
      vod_year: readXmlText(video, 'year'),
      vod_remarks: readXmlText(video, 'note'),
      vod_content: readXmlText(video, 'des'),
      vod_area: readXmlText(video, 'area'),
      vod_lang: readXmlText(video, 'lang'),
      vod_actor: readXmlText(video, 'actor'),
      vod_director: readXmlText(video, 'director'),
      type_id: readXmlText(video, 'tid'),
      type_name: readXmlText(video, 'type'),
    };

    const playGroups = video.querySelectorAll('dl > dd');
    if (playGroups.length > 0) {
      record.vod_play_from = playGroups.map((group) => group.getAttribute('flag') ?? '线路').join('$$$');
      record.vod_play_url = playGroups.map((group) => group.textContent.trim()).join('$$$');
    }
    return record;
  });

  const page = readNumber(listNode.getAttribute('page')) ?? 1;
  const pageCount = readNumber(listNode.getAttribute('pagecount'));
  const pageSizeValue = readNumber(listNode.getAttribute('pagesize'));
  const total = readNumber(listNode.getAttribute('recordcount'));

  return {
    class: classes,
    list: videos,
    page,
    pagecount: pageCount,
    limit: pageSizeValue,
    total,
  };
}

function parseHttpPayload(source: MovieSourceRecord, text: string): unknown {
  const normalized = text.replace(/^\uFEFF/, '').trim();
  if (normalized.startsWith('{') || normalized.startsWith('[')) {
    try {
      return JSON.parse(normalized) as unknown;
    } catch {
      throw new Error('HTTP API 返回的内容不是有效 JSON。');
    }
  }

  if (getHttpSiteType(source) === 0 || /^<(?:\?xml\b|rss\b)/i.test(normalized)) {
    return parseXmlPayload(normalized);
  }

  throw new Error('HTTP API 返回的内容既不是有效 JSON，也不是受支持的 RSS/XML。');
}

function sourceRaw(source: MovieSourceRecord): JsonRecord {
  const parsed = parseJson(source.raw_json);
  return isRecord(parsed) ? parsed : {};
}

function buildRequestHeaders(source: MovieSourceRecord): Record<string, string> {
  const raw = sourceRaw(source);
  const headers: Record<string, string> = { ...DEFAULT_HEADERS };

  const rawHeaders = raw.headers ?? raw.header;
  if (isRecord(rawHeaders)) {
    for (const [key, value] of Object.entries(rawHeaders)) {
      const text = readString(value);
      if (text) headers[key] = text;
    }
  } else if (typeof rawHeaders === 'string') {
    // TVBox 常见 header 字符串格式：Header$Value#Header$Value
    for (const part of rawHeaders.split('#')) {
      const separator = part.indexOf('$');
      if (separator <= 0) continue;
      const key = part.slice(0, separator).trim();
      const value = part.slice(separator + 1).trim();
      if (key && value) headers[key] = value;
    }
  }

  return headers;
}

function resolveApiUrl(source: MovieSourceRecord): URL {
  let url: URL;
  try {
    url = new URL(source.api);
  } catch {
    throw new Error(`影视源「${source.name}」的 HTTP API 地址无效。`);
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`影视源「${source.name}」只支持 HTTP/HTTPS API 地址。`);
  }

  return url;
}

function pageNumber(value: number | undefined): number {
  if (!Number.isFinite(value)) return 1;
  return Math.max(1, Math.floor(value ?? 1));
}

function pageSize(value: number | undefined): number {
  if (!Number.isFinite(value)) return DEFAULT_PAGE_SIZE;
  return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(value ?? DEFAULT_PAGE_SIZE)));
}

function getPayloadData(payload: unknown): JsonRecord {
  if (!isRecord(payload)) return {};
  if (isRecord(payload.data)) return payload.data;
  if (isRecord(payload.result)) return payload.result;
  return payload;
}

function getArrayAt(record: JsonRecord, key: string): unknown[] {
  const value = record[key];
  return Array.isArray(value) ? value : [];
}

function extractClassRecords(payload: unknown): TvBoxCategory[] {
  if (!isRecord(payload)) return [];
  const data = getPayloadData(payload);
  const rawClasses = [
    ...getArrayAt(payload, 'class'),
    ...getArrayAt(data, 'class'),
    ...getArrayAt(payload, 'classes'),
    ...getArrayAt(data, 'classes'),
  ];
  const seen = new Set<string>();
  const categories: TvBoxCategory[] = [];

  for (const value of rawClasses) {
    if (!isRecord(value)) continue;
    const id = readString(value.type_id ?? value.typeId ?? value.id);
    const name = readString(value.type_name ?? value.typeName ?? value.name);
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    categories.push({ id, name });
  }

  return categories;
}

function classifyCategories(categories: TvBoxCategory[]): {
  result: MovieCategory[];
  semanticIds: Map<MovieCategoryId, string>;
} {
  const result = sourceCategories(categories);
  return { result, semanticIds: categoryAliases(result) };
}

function extractListRecords(payload: unknown): JsonRecord[] {
  if (!isRecord(payload)) return [];
  const data = getPayloadData(payload);
  const candidates = [
    getArrayAt(payload, 'list'),
    getArrayAt(data, 'list'),
    getArrayAt(payload, 'data'),
    getArrayAt(payload, 'result'),
  ];

  for (const candidate of candidates) {
    if (candidate.length > 0 && candidate.every(isRecord)) {
      return candidate as JsonRecord[];
    }
  }

  return [];
}

/** Recognize a pasted catalogue endpoint from its response, independent of its URL suffix. */
export function detectTvBoxVodType(payload: unknown, xml?: string): 0 | 1 | null {
  if (xml !== undefined) {
    try {
      const parsed = parseXmlPayload(xml);
      return extractClassRecords(parsed).length || extractListRecords(parsed).some(
        record => readString(record.vod_id) && readString(record.vod_name),
      ) ? 0 : null;
    } catch {
      return null;
    }
  }
  if (extractListRecords(payload).some(record => readString(record.vod_id) && readString(record.vod_name))) return 1;
  const data = getPayloadData(payload);
  return isRecord(payload) && (Array.isArray(payload.list) || Array.isArray(data.list)) &&
    extractClassRecords(payload).length ? 1 : null;
}

function extractDetailRecord(payload: unknown): JsonRecord | null {
  const items = extractListRecords(payload);
  if (items.length > 0) return items[0];

  if (!isRecord(payload)) return null;
  const data = getPayloadData(payload);
  if (isRecord(data.vod)) return data.vod;
  if (isRecord(data)) {
    const looksLikeMovie = Boolean(
      data.vod_id ?? data.vod_name ?? data.id ?? data.name,
    );
    if (looksLikeMovie) return data;
  }
  return null;
}

function stripHtml(value: string | null): string | null {
  if (!value) return null;
  const text = value
    .replace(/<br\s*\/?\s*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return text || null;
}

function createMovieItem(source: MovieSourceRecord, record: JsonRecord): MovieItem | null {
  if (source.allowed_category_ids && !source.allowed_category_ids.includes(String(record.type_id))) return null;
  const id = readString(record.vod_id ?? record.id ?? record.vodId);
  const title = readString(record.vod_name ?? record.name ?? record.title);
  if (!id || !title) return null;

  const rawPoster = readString(
    record.vod_pic ?? record.pic ?? record.poster ?? record.cover,
  );
  let posterUrl: string | null = null;
  if (rawPoster) {
    try {
      posterUrl = resolveSourceHttpUrl(rawPoster, resolveApiUrl(source)).toString();
    } catch {
      posterUrl = null;
    }
  }

  return {
    id,
    sourceId: source.id,
    sourceKey: source.site_key,
    title,
    posterUrl,
    detailUrl: null,
    year: readString(record.vod_year ?? record.year),
    ...readMovieAliases(record),
    remarks: stripHtml(readString(record.vod_remarks ?? record.remarks ?? record.note)),
  };
}

function parseEpisodes(record: JsonRecord): MovieEpisode[] {
  const from = readString(record.vod_play_from ?? record.play_from) ?? '';
  const playUrl = readString(record.vod_play_url ?? record.play_url) ?? '';
  if (!playUrl) return [];

  const lines = playUrl.split('$$$');
  const lineNames = from ? from.split('$$$') : [];
  const episodes: MovieEpisode[] = [];

  lines.forEach((line, lineIndex) => {
    const lineId = `line-${lineIndex + 1}`;
    const lineName = lineNames[lineIndex]?.trim() || `线路 ${lineIndex + 1}`;

    line.split('#').forEach((entry, episodeIndex) => {
      const item = entry.trim();
      if (!item) return;

      const separator = item.indexOf('$');
      const name = separator >= 0
        ? item.slice(0, separator).trim() || `第 ${episodeIndex + 1} 集`
        : `第 ${episodeIndex + 1} 集`;
      const url = separator >= 0
        ? item.slice(separator + 1).trim()
        : item;
      if (!url) return;

      episodes.push({
        id: `${lineId}-${episodeIndex + 1}`,
        name,
        url,
        lineId,
        lineName,
      });
    });
  });

  return episodes;
}

function getPagination(payload: unknown, page: number, size: number, count: number): boolean {
  if (!isRecord(payload)) return count >= size;
  const data = getPayloadData(payload);
  const pageCount = readNumber(payload.pagecount ?? data.pagecount ?? payload.page_count ?? data.page_count);
  const currentPage = readNumber(payload.page ?? data.page);
  const total = readNumber(payload.total ?? data.total);
  const limit = readNumber(payload.limit ?? data.limit) ?? size;

  if (pageCount !== null) return page < pageCount;
  if (total !== null && limit > 0) return page * limit < total;
  if (currentPage !== null && currentPage > page) return true;
  return count >= size;
}

function normalizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]/g, '').trim();
}

export class TvBoxHttpAdapterError extends Error {
  constructor(
    message: string,
    public readonly status: number | null = null,
    public readonly url: string | null = null,
  ) {
    super(message);
    this.name = 'TvBoxHttpAdapterError';
  }
}

class TvBoxHttpClient {
  async request(source: MovieSourceRecord, params: Record<string, string>): Promise<unknown> {
    const url = resolveApiUrl(source);
    const t4 = standardT4(source);
    if (!t4) {
      for (const [key, value] of Object.entries(params)) {
        if (value !== '') url.searchParams.set(key, value);
      }
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

    try {
      const headers = buildRequestHeaders(source);
      for (const [key, value] of Object.entries(headers)) {
        headers[key] = normalizeHeaderValue(value);
      }

      const response = t4
        ? await requestT4(source, url, params, getSourceExtText(source), headers, controller.signal)
        : await fetch(url.toString(), { method: 'GET', headers, signal: controller.signal });

      if (!response.ok) {
        throw new TvBoxHttpAdapterError(
          `影视源「${source.name}」请求失败，HTTP ${response.status}。`,
          response.status,
          url.toString(),
        );
      }

      const declaredLength = Number(response.headers.get('content-length') ?? 0);
      if (declaredLength > MAX_RESPONSE_SIZE) {
        throw new TvBoxHttpAdapterError('影视源响应超过 12 MB，已停止读取。', response.status, url.toString());
      }

      const text = await response.text();
      if (text.length > MAX_RESPONSE_SIZE) {
        throw new TvBoxHttpAdapterError('影视源响应超过 12 MB，已停止解析。', response.status, url.toString());
      }

      try {
        const payload = parseHttpPayload(source, text);
        if (t4 && !isRecord(payload)) throw new Error('T4 接口需要返回 JSON 对象。');
        return payload;
      } catch (error) {
        throw new TvBoxHttpAdapterError(
          error instanceof Error
            ? error.message
            : 'HTTP API 返回了无法识别的数据格式。请确认此地址是 TVBox/MacCMS VOD API，而不是网页地址。',
          response.status,
          url.toString(),
        );
      }
    } catch (error) {
      if (error instanceof TvBoxHttpAdapterError) throw error;
      if (controller.signal.aborted) {
        throw new TvBoxHttpAdapterError(`影视源「${source.name}」请求超时（${REQUEST_TIMEOUT_MS}ms）。`, null, url.toString());
      }
      throw new TvBoxHttpAdapterError(
        `影视源「${source.name}」网络请求失败：${error instanceof Error ? error.message : String(error)}`,
        null,
        url.toString(),
      );
    } finally {
      clearTimeout(timeout);
    }
  }
}

const client = new TvBoxHttpClient();

function isHttpApiSource(source: MovieSourceRecord): boolean {
  if (source.api_kind !== 'http-api') return false;
  try {
    const url = new URL(source.api);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

function cachedCategories(sourceId: MovieSourceRecord) {
  const cached = categoryCache.get(sourceId);
  if (!cached || cached.expiresAt <= Date.now()) {
    categoryCache.delete(sourceId);
    return null;
  }
  return cached;
}

async function loadCategories(source: MovieSourceRecord) {
  const cached = cachedCategories(source);
  if (cached) return cached;

  const type = getHttpSiteType(source);
  const t4 = standardT4(source);
  const params: Record<string, string> = t4 ? { filter: 'true' } : { ac: 'list', pg: '1' };
  if (type === 4 && !t4) {
    params.filter = 'true';
    const ext = getSourceExtText(source);
    if (ext) params.ext = encodeBase64Utf8(ext);
  }
  const payload = await client.request(source, params);
  const categories = extractClassRecords(payload);
  const classified = classifyCategories(categories);
  const value = {
    homeItems: t4 ? extractListRecords(payload).slice(0, DEFAULT_PAGE_SIZE) : [],
    filters: getPayloadData(payload).filters,
    expiresAt: Date.now() + CATEGORY_CACHE_TTL_MS,
    categories,
    semanticIds: classified.semanticIds,
  };
  categoryCache.set(source, value);
  return value;
}

function categoryParams(
  source: MovieSourceRecord,
  query: MovieQuery,
  semanticIds: Map<MovieCategoryId, string>,
): Record<string, string> {
  const type = getHttpSiteType(source);
  const page = pageNumber(query.page);
  const size = pageSize(query.pageSize);
  const params: Record<string, string> = {
    ac: type === 0 ? 'videolist' : source.catalog_mode ?? 'list',
    pg: String(page),
    limit: String(size),
  };

  if (query.categoryId?.trim()) {
    params.t = query.categoryId.trim();
  } else if (query.categoryKey && query.categoryKey !== 'east-asia' && query.categoryKey !== 'western') {
    const typeId = semanticIds.get(query.categoryKey);
    if (typeId) params.t = typeId;
  }

  const filters = query.filters ?? {};
  const allowedFilters = ['area', 'year', 'lang', 'class', 'letter', 'by'];
  const declared = spiderFilters(cachedCategories(source)?.filters, params.t);
  const activeFilters: Record<string, string> = Object.create(null);
  for (const { id } of declared) {
    if (Object.hasOwn(filters, id) && filters[id]?.trim()) activeFilters[id] = filters[id].trim();
  }
  for (const key of allowedFilters) {
    const value = filters[key]?.trim();
    if (value) {
      params[key] = value;
      activeFilters[key] = value;
    }
  }

  if (query.categoryKey === 'east-asia' && !params.area) {
    params.area = '日本,韩国';
    activeFilters.area = params.area;
  } else if (query.categoryKey === 'western' && !params.area) {
    params.area = '美国,英国,法国,德国';
    activeFilters.area = params.area;
  }

  if (standardT4(source)) {
    const encoded = encodeBase64Utf8(JSON.stringify(activeFilters)).replace(/\+/g, '-').replace(/\//g, '_');
    return { ac: 'detail', pg: String(page), t: params.t ?? '', ext: encoded };
  }

  // TVBox type=1 supports the structured filter payload. Keep the direct
  // query parameters too for older MacCMS endpoints which ignore `f`.
  if ((type === 1 || type === 4) && source.filterable === 1 && Object.keys(activeFilters).length > 0) {
    params.f = JSON.stringify(activeFilters);
  }

  if (type === 4) {
    const ext = getSourceExtText(source);
    if (ext) params.ext = encodeBase64Utf8(ext);
    params.filter = 'true';
  }

  return params;
}

async function requestCatalogPayload(
  source: MovieSourceRecord,
  params: Record<string, string>,
): Promise<unknown> {
  const payload = await client.request(source, params);
  const records = extractListRecords(payload);
  const type = getHttpSiteType(source);

  // Some MacCMS feeds omit posters and years in list mode. Enrich the whole
  // page with one request while keeping the original order and pagination.
  if (records.length && params.ac === 'list' && (type === 1 || type === 2) &&
      records.every(row => row.vod_id != null && !row.vod_pic && !row.pic && !row.poster && !row.cover)) {
    try {
      const detail = await client.request(source, { ...params, ac: 'detail' });
      const byId = new Map(extractListRecords(detail).map(row => [String(row.vod_id), row]));
      if (isRecord(payload) && records.some(row => byId.get(String(row.vod_id))?.vod_pic)) {
        return { ...payload, list: records.map(row => ({ ...row, ...byId.get(String(row.vod_id)) })) };
      }
    } catch { /* The compact list remains usable when enrichment fails. */ }
  }
  if (records.length === 0 && type !== 0 && type !== 4 && params.ac === 'list') {
    return client.request(source, { ...params, ac: 'detail' });
  }
  return payload;
}

function isDirectMediaUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return /\.(?:m3u8|mp4|m4v|mov|mpd|ts|mkv|webm)(?:$|\/)/i.test(url.pathname) ||
      /(?:^|[?&])format=(?:m3u8|mp4|hls)(?:&|$)/i.test(url.search);
  } catch {
    return false;
  }
}

export const tvboxHttpAdapter: MovieSourceAdapter = {
  id: 'tvbox-http',

  supports(source) {
    return isHttpApiSource(source);
  },

  getCapabilities(source): SourceCapabilities {
    const available = isHttpApiSource(source);
    const state = available
      ? { status: 'supported' as const, reason: null }
      : { status: 'unsupported' as const, reason: '此地址不是有效的 HTTP/HTTPS API。' };

    return {
      catalog: state,
      search: source.searchable === 1 ? state : {
        status: 'unsupported',
        reason: '此影视源在订阅配置中未声明 searchable。',
      },
      detail: state,
      playback: state,
    };
  },

  async getCategories(source): Promise<MovieCategory[]> {
    if (!isHttpApiSource(source)) return [];
    const result = await loadCategories(source);
    return classifyCategories(result.categories).result;
  },

  getFilters(source, categoryId): MovieFilterDefinition[] {
    const cached = cachedCategories(source);
    const options = spiderFilters(cached?.filters, cached?.semanticIds.get(categoryId) ?? categoryId);
    if (options.length || standardT4(source)) return options;
    const areaValues = categoryId === 'east-asia'
      ? ['日本', '韩国']
      : categoryId === 'western'
        ? ['美国', '英国', '法国', '德国']
        : FILTER_OPTIONS.area.values;

    return [
      {
        id: 'area',
        name: FILTER_OPTIONS.area.name,
        options: [
          { value: '', label: '全部' },
          ...areaValues.map((value) => ({ value, label: value })),
        ],
      },
      ...(['year', 'lang', 'letter', 'by'] as const).map((id) => ({
        id,
        name: FILTER_OPTIONS[id].name,
        options: [
          { value: '', label: '全部' },
          ...FILTER_OPTIONS[id].values.map((value) => ({ value, label: value })),
        ],
      })),
    ];
  },

  async getCatalog(source, query): Promise<MovieListResult> {
    const page = pageNumber(query.page);
    const size = pageSize(query.pageSize);
    const categories = await loadCategories(source);
    const useHome = standardT4(source) && !query.categoryKey && !query.categoryId &&
      !Object.values(query.filters ?? {}).some(Boolean) && page === 1 && categories.homeItems.length > 0;
    const defaultCategory = standardT4(source) && !query.categoryKey && !query.categoryId
      ? categories.categories[0]?.id : undefined;
    const payload = useHome ? { list: categories.homeItems, page: 1, pagecount: 1 }
      : await requestCatalogPayload(
        source, categoryParams(source, defaultCategory ? { ...query, categoryId: defaultCategory } : query, categories.semanticIds),
      );
    const records = extractListRecords(payload);
    const items = records
      .map((record) => createMovieItem(source, record))
      .filter((item): item is MovieItem => item !== null);

    return {
      items,
      page,
      hasMore: getPagination(payload, page, size, items.length),
    };
  },

  async search(source, query): Promise<MovieListResult> {
    const keyword = query.keyword?.trim();
    if (!keyword) throw new Error('请输入搜索关键词。');
    if (source.searchable !== 1) throw new Error(`影视源「${source.name}」未启用搜索。`);

    const page = pageNumber(query.page);
    const size = pageSize(query.pageSize);
    const t4 = standardT4(source);
    const params: Record<string, string> = t4 ? { wd: keyword, quick: 'false', pg: String(page) } : {
      ac: 'videolist', wd: keyword, pg: String(page), limit: String(size),
    };
    if (!t4 && getHttpSiteType(source) === 4) {
      const ext = getSourceExtText(source);
      if (ext) params.ext = encodeBase64Utf8(ext);
      params.filter = 'true';
    }
    const payload = await client.request(source, params);
    const records = extractListRecords(payload);
    const items = records
      .map((record) => createMovieItem(source, record))
      .filter((item): item is MovieItem => item !== null);

    return {
      items,
      page,
      hasMore: getPagination(payload, page, size, items.length),
    };
  },

  async getDetail(source, item): Promise<MovieDetail> {
    const params: Record<string, string> = {
      ac: getHttpSiteType(source) === 0 ? 'videolist' : 'detail',
      ids: item.id,
    };
    if (getHttpSiteType(source) === 4 && !standardT4(source)) {
      const ext = getSourceExtText(source);
      if (ext) params.ext = encodeBase64Utf8(ext);
    }
    const payload = await client.request(source, params);
    const record = extractDetailRecord(payload);
    if (record && source.allowed_category_ids && !source.allowed_category_ids.includes(String(record.type_id))) {
      throw new Error('该影片不属于本片源的公开分类。');
    }
    if (!record) throw new Error(`影视源「${source.name}」没有返回影片详情（ID：${item.id}）。`);

    const title = readString(record.vod_name ?? record.name ?? record.title) ?? item.title;
    const rawPoster = readString(record.vod_pic ?? record.pic ?? record.poster);
    let posterUrl = item.posterUrl;
    if (rawPoster) {
      try {
        posterUrl = resolveSourceHttpUrl(rawPoster, resolveApiUrl(source)).toString();
      } catch {
        // 保留列表页已有海报地址。
      }
    }

    return {
      id: item.id,
      sourceId: source.id,
      sourceKey: source.site_key,
      title,
      posterUrl,
      overview: stripHtml(readString(record.vod_content ?? record.content ?? record.description)),
      year: readString(record.vod_year ?? record.year) ?? item.year,
      aliases: readMovieAliases(record).aliases ?? item.aliases,
      ...readMovieFields(record),
      episodes: parseEpisodes(record),
    };
  },

  async getPlayback(source, episode): Promise<PlaybackResult> {
    const headers = buildRequestHeaders(source);
    const endpoint = resolveApiUrl(source);
    if (standardT4(source)) {
      if (!episode.url.trim()) throw new Error('T4 分集缺少播放 ID。');
      const payload = await client.request(source, { play: episode.url, flag: episode.lineName ?? '' });
      return mediaResult(playbackPayload(payload, endpoint), url =>
        forwardedSiteHeaders(headers, endpoint, resolveSourceHttpUrl(url)));
    }
    let url: URL;
    try {
      url = resolveSourceHttpUrl(episode.url, resolveApiUrl(source));
    } catch {
      throw new Error(`影视源「${source.name}」返回了无效的播放地址。`);
    }

    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new Error(`当前播放器不支持此播放协议：${url.protocol}`);
    }

    if (getHttpSiteType(source) === 4 && !isDirectMediaUrl(url.toString())) {
      const params: Record<string, string> = {
        play: episode.url,
        flag: episode.lineName ?? '',
      };
      const ext = getSourceExtText(source);
      if (ext) params.ext = encodeBase64Utf8(ext);

      const payload = await client.request(source, params);
      return mediaResult(playbackPayload(payload, endpoint), url =>
        forwardedSiteHeaders(headers, endpoint, resolveSourceHttpUrl(url)));
    }

    return {
      url: url.toString(),
      headers: forwardedSiteHeaders(headers, endpoint, url),
    };
  },
};
