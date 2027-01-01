import { checkSourceOperation, operationTimeout, sourceOperation } from '../source-operation';
import { installZipJavaScript, zipScriptFiles } from './zip-script-modules';
import { installZipExt } from './zip-ext';
import { remoteScriptDependencies } from './remote-script-dependencies';
import { resolveVodPayload } from './vod-playback-resolver';
import { downloadSpiderScript } from './script-download';
import { sourceCategories, categoryAliases } from './source-categories';
import { quickJSHelpers, quickJSBundledHost } from './quickjs-helpers';
import { SourceCache } from './source-cache';
import { resolveSourceHttpUrl } from '../source-http-url';
import { spiderFilters } from './spider-filters';
import type { MovieSourceRecord } from '../../types/subscription';
import { readMovieAliases, readMovieFields } from '../movie-identity';
import type {
  MovieCategory,
  MovieCategoryId,
  MovieDetail,
  MovieEpisode,
  MovieItem,
  MovieListResult,
  MovieSourceAdapter,
  PlaybackResult,
  SourceCapabilities,
} from '../../types/source-adapter';
import { createQuickJSRuntimeSession, isQuickJSNativeAvailable } from '../script-runtimes/quickjs-runtime';
import { bindSourceQuickJS } from './source-quickjs-operation';
import { resolveSourceScriptUrl } from '../source-script-url';

const SCRIPT_TIMEOUT_MS = 60_000;
const SCRIPT_MAX_SIZE = 2 * 1024 * 1024;
const SCRIPT_CACHE_TTL_MS = 5 * 60 * 1000;

type JsonRecord = Record<string, unknown>;
type ScriptCacheEntry = {
  api: string;
  extJson: string | null;
  expiresAt: number;
  script: string;
  isModule: boolean;
  moduleURL: string;
};

const spiderQueue = new Map<string, Promise<void>>();
const localCache = new SourceCache<string[][]>(24);
const scriptCache = new SourceCache<ScriptCacheEntry>(12);
const filterCache = new SourceCache<unknown>();
const categoryCache = new SourceCache<Map<MovieCategoryId, string>>();
const scriptUrlCache = new SourceCache<URL>();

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

function sourceRaw(source: MovieSourceRecord): JsonRecord {
  const parsed = parseJson(source.raw_json);
  return isRecord(parsed) ? parsed : {};
}

function getScriptUrl(source: MovieSourceRecord): URL | null {
  try {
    const url = new URL(source.api);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

function configuredHeaders(source: MovieSourceRecord): Record<string, string> {
  const raw = sourceRaw(source);
  const value = raw.headers ?? raw.header;
  const headers: Record<string, string> = {};
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      const text = readString(item);
      if (text) headers[key] = text;
    }
  } else if (typeof value === 'string') {
    for (const part of value.split('#')) {
      const separator = part.indexOf('$');
      if (separator <= 0) continue;
      headers[part.slice(0, separator).trim()] = part.slice(separator + 1).trim();
    }
  }
  return headers;
}

function requestHeaders(source: MovieSourceRecord): Record<string, string> {
  return {
    Accept: 'application/javascript, text/javascript, text/plain, */*',
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
    ...configuredHeaders(source),
  };
}

async function loadScript(source: MovieSourceRecord): Promise<ScriptCacheEntry> {
  const cached = scriptCache.get(source);
  if (
    cached &&
    cached.api === source.api &&
    cached.extJson === source.ext_json &&
    cached.expiresAt > Date.now()
  ) {
    scriptUrlCache.set(source, new URL(cached.moduleURL));
    return cached;
  }

  if (!isRemoteScriptSource(source)) {
    throw new Error(
      `JavaScript 片源「${source.name}」必须指向独立的 HTTP(S) .js/.mjs/.cjs 脚本文件。`,
    );
  }
  const url = await resolveSourceScriptUrl(source);
  const { script, url: finalUrl } = source.local_script_text
    ? { script: source.local_script_text, url }
    : await downloadSpiderScript(url, requestHeaders(source), 'JavaScript Spider', SCRIPT_MAX_SIZE, operationTimeout(source, 15000), sourceOperation(source)?.signal);
  // Redirected entry URL determines relative imports and poster/playback URLs.
  const requestedPath = url.pathname;
  const isModule = !/\.cjs$/i.test(requestedPath) && (
    source.api_kind === 'csp-plugin' || /\.mjs$/i.test(requestedPath) || /\.mjs$/i.test(finalUrl.pathname) ||
    /^\s*(?:import\b\s*(?:[\w*{]|['"])|export\b\s*(?:default|\*|\{|const|let|var|class|function|async))/m.test(script)
  );
  const entry = {
    api: source.api,
    extJson: source.ext_json,
    expiresAt: Date.now() + SCRIPT_CACHE_TTL_MS,
    script, isModule, moduleURL: finalUrl.toString(),
  };
  scriptUrlCache.set(source, finalUrl);
  scriptCache.set(source, entry);
  return entry;
}

function toJsonLiteral(value: unknown): string {
  return JSON.stringify(value ?? null);
}

/**
 * CatVod receives the extension as the original string. TVBox JSON stores it
 * in ext; ext_json is the database serialization of that value. Preserve
 * strings and serialize object extensions back to JSON text.
 */
function getSpiderExtension(source: MovieSourceRecord): string {
  const value = parseJson(source.ext_json);
  if (typeof value === 'string') return value;
  if (value === null || value === undefined) return source.ext_json ?? '';
  return JSON.stringify(value);
}

const QUICKJS_SPIDER_COMPATIBILITY_BOOTSTRAP = String.raw`
(function () {
  const nativeRequest = globalThis.__marcoNativeRequest;
  if (!nativeRequest) throw new Error('QuickJS native HTTP bridge is unavailable.');

  const defaultHeaders = globalThis.__marcoDefaultHeaders || {};
  const mergeHeaders = (headers) => Object.assign({}, defaultHeaders, headers || {});
  const rawRequest = (url, options) => nativeRequest(String(url), Object.assign({}, options || {}, {
    headers: mergeHeaders(options && options.headers),
  }));

  const net = {
    async req(url, options) {
      const response = rawRequest(url, options);
      return {
        error: !response.ok,
        code: response.status || 0,
        status: response.status || 0,
        body: response.body || '',
        content: response.body || '',
        headers: response.headers || {},
        url: response.url || String(url),
      };
    },
    async json(url, options) {
      const response = await net.req(url, options);
      if (response.error) throw new Error('HTTP ' + response.code + ': ' + response.url);
      try { return JSON.parse(response.body || 'null'); }
      catch (error) { throw new Error('Invalid JSON response: ' + String(error)); }
    },
    async get(url, headers) {
      const response = await net.req(url, { method: 'GET', headers: headers || {} });
      if (response.code === 0) throw new Error('HTTP request failed: ' + response.url);
      return response.body;
    },
    async post(url, body, headers) {
      const response = await net.req(url, { method: 'POST', body, headers: headers || {} });
      if (response.code === 0) throw new Error('HTTP request failed: ' + response.url);
      return response.body;
    },
    async request(url, options) { return net.req(url, options); },
  };

  const store = new Map(globalThis.__marcoLocal || []);
  const keyOf = (group,key) => JSON.stringify([String(group),String(key)]);
  globalThis.local = {
    get: (group,key) => store.get(keyOf(group,key)) || '',
    set(group,key,value) {
      if (String(value).length > 16384 || String(key).length + String(group).length > 512) return;
      store.set(keyOf(group,key),String(value));
      if (store.size > 64) store.delete(store.keys().next().value);
    },
    delete: (group,key) => store.delete(keyOf(group,key)),
  };
  globalThis.__marcoLocalEntries = () => Array.from(store);
  globalThis.ENV = Object.freeze({
    get:(key,fallback='')=>local.get('ENV',key)||fallback,
    set:(key,value)=>local.set('ENV',key,value==null?'':value),
    delete:key=>local.delete('ENV',key),
  });
  globalThis.s2t = globalThis.t2s = value => value; // Conversion dictionaries are not available.
  globalThis.getProxy = globalThis.getPort = () => { throw Error('Local proxy playback is not available'); };
  const request = (address, options = {}) => {
    const headers = Object.assign({}, options.headers || options.header || {});
    let body = options.body;
    if (options.data != null) {
      if (typeof options.data === 'string') body = options.data;
      else if (options.postType === 'json') {
        body = JSON.stringify(options.data);
        headers['Content-Type'] ||= 'application/json';
      } else {
        body = Object.entries(options.data).map(([k,v]) => encodeURIComponent(k)+'='+encodeURIComponent(v)).join('&');
        headers['Content-Type'] ||= 'application/x-www-form-urlencoded';
      }
    }
    const raw = rawRequest(address, Object.assign({}, options, {headers, body, timeoutMs:options.timeoutMs || options.timeout || 15000}));
    let content = raw.body || '';
    if (options.buffer && raw.bodyEncoding === 'base64') {
      content = options.buffer === 2 ? content : Buffer.from(content,'base64');
      if (options.buffer === 1) content = Array.from(content);
    }
    const result = { content, body:content, code:raw.status, statusCode:raw.status,
      status:raw.status, ok:raw.ok, headers:raw.headers || {}, url:raw.url || String(address),
      json: async () => JSON.parse(raw.body), text: async () => raw.body || '' };
    if (typeof options.complete === 'function') options.complete(result);
    return result;
  };
  globalThis.req = globalThis._http = request;
  globalThis.http = (url, options) => options && options.async === false ? request(url, options) : Promise.resolve(request(url, options));
  if (globalThis.__marcoPort) globalThis.fetch = request;
  globalThis.print = globalThis.log || function () {};
  globalThis.net = net;
  globalThis.global = globalThis.window = globalThis.self = globalThis;
  globalThis.__JS_SPIDER__ = undefined;
  if (!globalThis.console) {
    const write = function () {};
    globalThis.console = { log: write, info: write, warn: write, error: write, debug: write };
  }
  if (typeof globalThis.log !== 'function') globalThis.log = function () {};

  // CatVod scripts commonly import the Spider base from the catvod compatibility module.
  // Only the self-contained compatibility module is provided; Node modules
  // and filesystem/process access are intentionally not exposed.
  class MarcoSpiderBase {
    constructor() { this.extend = ''; this.header = {}; this.net = net; }
    init(extend) { this.extend = extend == null ? '' : String(extend); }
    getName() { return this.constructor && this.constructor.name || 'Spider'; }
    getDependence() { return []; }
    isVideoFormat(url) { return /\.(m3u8|mp4|m4v|mov|ts|mkv|webm)(?:$|[?#])/i.test(String(url)); }
    manualVideoCheck() { return false; }
  }
  const catvod = { Spider: MarcoSpiderBase, net };
  const moduleObject = { exports: {} };
  globalThis.module = moduleObject;
  globalThis.__marcoModuleExportAssigned = false;
  Object.defineProperty(moduleObject, 'exports', {
    configurable: false, enumerable: true,
    get: function () { return moduleObject.__marcoExportsValue; },
    set: function (value) { moduleObject.__marcoExportsValue = value; globalThis.__marcoModuleExportAssigned = true; },
  });
  moduleObject.__marcoExportsValue = {};
  globalThis.exports = moduleObject.exports;
  globalThis.require = function (name) {
    if (name === 'catvod') return catvod;
    throw new Error('QuickJS Spider dependency is not bundled: ' + String(name));
  };
  globalThis.__marcoCatVodBase = MarcoSpiderBase;
})();
`;

function parseRuntimeValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try {
    return JSON.parse(trimmed) as unknown;
  } catch {
    return value;
  }
}

async function withSpider<T>(
  source: MovieSourceRecord,
  action: (call: (methodNames: string[], args: unknown[]) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  const queueKey = JSON.stringify([source.id, source.api, source.ext_json, source.subscription_yingxia_ports_json]);
  const previous = spiderQueue.get(queueKey) ?? Promise.resolve();
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const tail = previous.catch(() => {}).then(() => gate);
  spiderQueue.set(queueKey, tail);
  await previous.catch(() => {});
  try {
    return await runSpider(source, action);
  } finally {
    release();
    if (spiderQueue.get(queueKey) === tail) spiderQueue.delete(queueKey);
  }
}

async function runSpider<T>(
  source: MovieSourceRecord,
  action: (call: (methodNames: string[], args: unknown[]) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  checkSourceOperation(source);
  const { script, isModule, moduleURL } = await loadScript(source);
  checkSourceOperation(source);
  const session = bindSourceQuickJS(source, await createQuickJSRuntimeSession());

  try {
    await session.execute(
      `globalThis.__marcoPort = ${source.api_kind === 'csp-plugin' || /\b__jsEvalReturn\b/.test(script)};
       globalThis.__marcoLocal = ${toJsonLiteral(localCache.get(source) ?? [])};
       globalThis.__marcoDefaultHeaders = ${toJsonLiteral(configuredHeaders(source))};`,
      { timeoutMs: SCRIPT_TIMEOUT_MS },
    );
    await installZipExt(source, code => session.execute(code, { timeoutMs: SCRIPT_TIMEOUT_MS }));
    await session.execute(quickJSHelpers + QUICKJS_SPIDER_COMPATIBILITY_BOOTSTRAP, { timeoutMs: SCRIPT_TIMEOUT_MS });
    await session.execute(quickJSBundledHost + remoteScriptDependencies, { timeoutMs: SCRIPT_TIMEOUT_MS });
    const files = await zipScriptFiles(source);
    if (files) {
      await installZipJavaScript(files, code => session.execute(code, { timeoutMs: SCRIPT_TIMEOUT_MS }));
      await session.execute(`globalThis.__marcoZipRequire(${toJsonLiteral(moduleURL ?? source.api)});`, { timeoutMs: SCRIPT_TIMEOUT_MS });
    } else if (moduleURL && !moduleURL.startsWith('https://local-spider.invalid/')) {
      await session.execute(`globalThis.__marcoInstallRemoteDependencies(${toJsonLiteral(moduleURL)}, false);`, { timeoutMs: SCRIPT_TIMEOUT_MS });
    }
    if (isModule) {
      if (!moduleURL) throw new Error('ES Module Spider 缺少有效的入口 URL。');
      await session.executeModule(script, moduleURL, { timeoutMs: SCRIPT_TIMEOUT_MS }).catch(error => {
        scriptCache.delete(source);
        throw error;
      });
      await session.execute(
        `globalThis.__marcoSpider = globalThis.__marcoModuleNamespace && (globalThis.__marcoModuleNamespace.default || globalThis.__marcoModuleNamespace.Spider || globalThis.__marcoModuleNamespace.spider || globalThis.__marcoModuleNamespace);`,
        { timeoutMs: SCRIPT_TIMEOUT_MS },
      );
    } else {
      await session.execute(script, { timeoutMs: SCRIPT_TIMEOUT_MS }).catch(error => {
        scriptCache.delete(source);
        throw error;
      });
    }

    const ext = getSpiderExtension(source);
    const initializeCode = `\n(async function(){\n` +
      `const ns = globalThis.__marcoModuleNamespace;\n` +
      `const factory = ns && ns.__jsEvalReturn || (typeof __jsEvalReturn === 'function' ? __jsEvalReturn : null);\n` +
      `let candidate = globalThis.__JS_SPIDER__ || (factory ? await factory() : globalThis.__marcoSpider) || globalThis.spider || null;\n` +
      `if (!candidate && typeof __jsEvalReturn === 'function') candidate = await __jsEvalReturn();\n` +
      `if (!candidate && globalThis.module && globalThis.module.exports && (globalThis.__marcoModuleExportAssigned || Object.keys(globalThis.module.exports).length > 0)) candidate = globalThis.module.exports;\n` +
      `if (!candidate && typeof Spider === 'function') candidate = Spider;\n` +
      `if (!candidate && typeof spider === 'function') candidate = spider;\n` +
      `if (candidate && candidate.default) candidate = candidate.default;\n` +
      `if (candidate && candidate.Spider && typeof candidate.Spider === 'function') candidate = candidate.Spider;\n` +
      `if (typeof candidate === 'function') {\n` +
      `  try { candidate = new candidate(); } catch (constructError) { candidate = await candidate(); }\n` +
      `}\n` +
      `if (!candidate || (typeof candidate !== 'object' && typeof candidate !== 'function')) {\n` +
      `throw new Error('Spider 脚本必须提供 Spider 类、spider 对象、module.exports 或 __jsEvalReturn()。');\n` +
      `}\n` +
      `globalThis.__marcoSpider = candidate;\n` +
      `if (!candidate.net && Object.isExtensible(candidate)) candidate.net = globalThis.net;\n` +
      `if (typeof candidate.init === 'function') await candidate.init(factory ? ${toJsonLiteral({ stype: 3, skey: source.site_key, ext })} : ${toJsonLiteral(ext)});\n` +
      `return true;\n` +
      `})()`;

    await session.execute(initializeCode, { timeoutMs: SCRIPT_TIMEOUT_MS }).catch(error => {
      scriptCache.delete(source);
      throw error;
    });

    const call = async (methodNames: string[], args: unknown[]) => {
      const callCode = `\n(async function(){\n` +
        `const instance = globalThis.__marcoSpider;\n` +
        `const names = ${toJsonLiteral(methodNames)};\n` +
        `const name = names.slice().reverse().find(key => typeof instance[key] === 'function');\n` +
        `if (!name) throw new Error('Spider method not implemented: ' + names.join(' / '));\n` +
        `const args = ${toJsonLiteral(args)};\n` +
        `if (name === 'detail' && Array.isArray(args[0]) && args[0].length === 1) args[0] = args[0][0];\n` +
        `if (name === 'detailContent' && !Array.isArray(args[0])) args[0] = [args[0]];\n` +
        `if (name === 'category') args[1] = Number(args[1]) || 1;\n` +
        `if (name === 'search') args[2] = Number(args[2]) || 1;\n` +
        `return await instance[name].apply(instance, args);\n` +
        `})()`;
      return parseRuntimeValue(
        await session.execute(callCode, { timeoutMs: SCRIPT_TIMEOUT_MS }),
      );
    };

    const result = await action(call);
    checkSourceOperation(source);
    const local = await session.execute('globalThis.__marcoLocalEntries()', { timeoutMs: 1000 }).catch(() => null);
    if (Array.isArray(local) && local.length <= 64 && JSON.stringify(local).length <= 65536
        && local.every(pair => Array.isArray(pair) && pair.length === 2 && pair.every(v => typeof v === 'string'))) {
      localCache.set(source, local);
    }
    return result;
  } finally {
    // CatVod Spider implementations may allocate timers, caches or request
    // resources during init. Give their optional destroy hook a short window
    // before disposing the isolated QuickJS session.
    try {
      await session.execute(
        `\n(async function(){ const instance = globalThis.__marcoSpider; if (instance && typeof instance.destroy === 'function') await instance.destroy(); return true; })()`,
        { timeoutMs: 5_000 },
      );
    } catch {
      // Cleanup must never hide the original Spider result or exception.
    }
    await session.dispose();
  }
}

function toArray(value: unknown): JsonRecord[] {
  if (Array.isArray(value)) return value.filter(isRecord);
  if (!isRecord(value)) return [];
  const data = isRecord(value.data) ? value.data : value;
  const list = Array.isArray(data.list)
    ? data.list
    : Array.isArray(data.vod_list)
      ? data.vod_list
      : Array.isArray(data.items)
        ? data.items
        : [];
  return list.filter(isRecord);
}

function getRootRecord(value: unknown): JsonRecord {
  if (!isRecord(value)) return {};
  if (isRecord(value.data)) return value.data;
  return value;
}

function getCategoriesFromResult(value: unknown): { id: string; name: string }[] {
  const root = getRootRecord(value);
  const raw = Array.isArray(root.class)
    ? root.class
    : Array.isArray(root.classes)
      ? root.classes
      : Array.isArray(root.category)
        ? root.category
        : [];

  return raw
    .filter(isRecord)
    .map((item) => ({
      id: readString(item.type_id ?? item.id ?? item.typeId) ?? '',
      name: readString(item.type_name ?? item.name ?? item.typeName) ?? '',
    }))
    .filter((item) => item.id && item.name);
}

function mapSemanticCategories(values: MovieCategory[]): { categories: MovieCategory[]; ids: Map<MovieCategoryId, string> } {
  const categories = sourceCategories(values);
  return { categories, ids: categoryAliases(categories) };
}

function normalizeMovieItem(source: MovieSourceRecord, record: JsonRecord, base: URL | null): MovieItem | null {
  const id = readString(record.vod_id ?? record.id ?? record.vodId ?? record.video_id);
  const title = readString(record.vod_name ?? record.name ?? record.title);
  if (!id || !title) return null;

  const image = readString(record.vod_pic ?? record.pic ?? record.cover ?? record.poster);
  let posterUrl: string | null = null;
  if (image) {
    try {
      posterUrl = resolveSourceHttpUrl(image, base).toString();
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
    detailUrl: readString(record.vod_url ?? record.url ?? record.detailUrl),
    year: readString(record.vod_year ?? record.year),
    ...readMovieAliases(record),
    remarks: readString(record.vod_remarks ?? record.remarks ?? record.note),
  };
}

function parseScriptEpisodes(record: JsonRecord): MovieEpisode[] {
  const from = readString(record.vod_play_from ?? record.play_from) ?? '';
  const playUrl = readString(record.vod_play_url ?? record.play_url) ?? '';
  if (!playUrl) {
    const rawEpisodes = Array.isArray(record.episodes) ? record.episodes : [];
    return rawEpisodes.filter(isRecord).map((episode, index) => ({
      id: readString(episode.id) ?? `episode-${index + 1}`,
      name: readString(episode.name ?? episode.title) ?? `第 ${index + 1} 集`,
      url: readString(episode.url ?? episode.link) ?? '',
      lineId: readString(episode.lineId) ?? 'line-1',
      lineName: readString(episode.lineName) ?? '默认线路',
    })).filter((episode) => episode.url);
  }

  const lines = playUrl.split('$$$');
  const lineNames = from.split('$$$');
  const episodes: MovieEpisode[] = [];
  lines.forEach((line, lineIndex) => {
    const lineId = `line-${lineIndex + 1}`;
    const lineName = lineNames[lineIndex]?.trim() || `线路 ${lineIndex + 1}`;
    line.split('#').forEach((entry, episodeIndex) => {
      const separator = entry.indexOf('$');
      const name = separator >= 0 ? entry.slice(0, separator).trim() : `第 ${episodeIndex + 1} 集`;
      const url = separator >= 0 ? entry.slice(separator + 1).trim() : entry.trim();
      if (!url) return;
      episodes.push({ id: `${lineId}-${episodeIndex + 1}`, name: name || `第 ${episodeIndex + 1} 集`, url, lineId, lineName });
    });
  });
  return episodes;
}

function paginationHasMore(value: unknown, page: number, size: number, count: number): boolean {
  const root = getRootRecord(value);
  const pageCount = readNumber(root.pagecount ?? root.page_count ?? root.totalPages);
  const total = readNumber(root.total ?? root.totalCount);
  const limit = readNumber(root.limit ?? root.pageSize) ?? size;
  if (pageCount !== null) return page < pageCount;
  if (total !== null && limit > 0) return page * limit < total;
  return count >= size;
}

function normalizeSpiderResult(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return value;
    try {
      return JSON.parse(trimmed) as unknown;
    } catch {
      return value;
    }
  }
  return value;
}

function isRemoteScriptSource(source: MovieSourceRecord): boolean {
  if (source.api_kind === 'javascript' && source.adapter_pack_name && source.local_script_text) return true;
  return source.api_kind === 'csp-plugin' || source.api_kind === 'javascript' && /\.(?:js|mjs|cjs)(?:$|[?#])/i.test(source.api.trim());
}

export function javascriptSpiderRuntimeAvailable(): boolean {
  return typeof isQuickJSNativeAvailable !== 'function' || isQuickJSNativeAvailable();
}

export const javascriptSpiderAdapter: MovieSourceAdapter = {
  id: 'javascript',

  supports(source) {
    return source.api_kind === 'javascript';
  },

  getCapabilities(source): SourceCapabilities {
    if (!isRemoteScriptSource(source)) {
      const pending = {
        status: 'pending' as const,
        reason: '此 JavaScript 片源不是独立 HTTP/HTTPS .js/.mjs/.cjs 脚本文件；Drpy 规则标识和其他脚本类型由专用适配器处理。',
      };
      return { catalog: pending, search: pending, detail: pending, playback: pending };
    }

    if (typeof isQuickJSNativeAvailable === 'function' && !isQuickJSNativeAvailable()) {
      const pending = { status: 'pending' as const, reason: '当前安装包未包含 QuickJS 原生模块；需要重新编译并安装 iOS Development Build。' };
      return { catalog: pending, search: pending, detail: pending, playback: pending };
    }
    const supported = { status: 'supported' as const, reason: null };
    return {
      catalog: supported,
      search: source.searchable === 1 ? supported : {
        status: 'unsupported',
        reason: '此影视源未声明 searchable。',
      },
      detail: supported,
      playback: supported,
    };
  },


  ...createCatVodOperations(withSpider, source => scriptUrlCache.get(source) ?? getScriptUrl(source)),
};

type CatVodOperations = Required<Pick<MovieSourceAdapter,
  'getCategories' | 'getFilters' | 'getCatalog' | 'search' | 'getDetail' | 'getPlayback'
>>;

export function createCatVodOperations(
  invokeSpider: typeof withSpider,
  getBaseUrl: (source: MovieSourceRecord) => URL | null,
): CatVodOperations {
  return {
    async getCategories(source): Promise<MovieCategory[]> {
      return invokeSpider(source, async (call) => {
        const home = await call(['homeContent', 'home'], [source.api_kind === 'csp-plugin' || source.filterable === 1]);
        const categories = mapSemanticCategories(getCategoriesFromResult(home));
        filterCache.set(source, getRootRecord(home).filters);
        categoryCache.set(source, categories.ids);
        return categories.categories;
      });
    },

    getFilters(source, categoryId) {
      const filters = spiderFilters(filterCache.get(source), categoryCache.get(source)?.get(categoryId) ?? categoryId);
      if (filters.length) return filters;
      return [];
    },

    async getCatalog(source, query): Promise<MovieListResult> {
      const page = Math.max(1, Math.floor(query.page ?? 1));
      const size = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 24)));
      let categoryId = query.categoryId?.trim() ?? '';
      if (!categoryId && query.categoryKey && query.categoryKey !== 'east-asia' && query.categoryKey !== 'western') {
        const cached = categoryCache.get(source);
        categoryId = cached?.get(query.categoryKey) ?? '';
      }
      const filters = { ...query.filters };
      if (!filters.area && query.categoryKey === 'east-asia') filters.area = '日本,韩国';
      if (!filters.area && query.categoryKey === 'western') filters.area = '美国,英国,法国,德国';
      const result = normalizeSpiderResult(await invokeSpider(source, async (call) => {
        if (!categoryId && !query.categoryKey && page === 1) {
          const home = await call(['homeContent', 'home'], [true]).catch(error => {
            if (String(error).includes('Spider method not implemented')) return {};
            throw error;
          });
          try {
            const recommendations = await call(['homeVideoContent', 'homeVod'], []);
            if (toArray(recommendations).length) return recommendations;
          } catch { /* Optional recommendations. */ }
          if (toArray(home).length) return home;
          categoryId = getCategoriesFromResult(home)[0]?.id ?? '';
        }
        if (!categoryId && query.categoryKey) {
          const home = await call(['homeContent','home'], [true]);
          const mapped = mapSemanticCategories(getCategoriesFromResult(home));
          categoryCache.set(source,mapped.ids);
          filterCache.set(source,getRootRecord(home).filters);
          categoryId = mapped.ids.get(query.categoryKey) ?? '';
        }
        return call(['categoryContent', 'category'], [categoryId, String(page), source.api_kind === 'csp-plugin' || source.filterable === 1, filters]);
      }));
      const root = getRootRecord(result);
      const items = toArray(result)
        .map((record) => normalizeMovieItem(source, record, getBaseUrl(source)))
        .filter((item): item is MovieItem => item !== null);
      return { items, page, hasMore: paginationHasMore(root, page, size, items.length) };
    },

    async search(source, query): Promise<MovieListResult> {
      const keyword = query.keyword?.trim();
      if (!keyword) throw new Error('请输入搜索关键词。');
      if (source.searchable !== 1) throw new Error(`影视源「${source.name}」未启用搜索。`);
      const page = Math.max(1, Math.floor(query.page ?? 1));
      const size = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 24)));
      const result = normalizeSpiderResult(await invokeSpider(source, (call) =>
        call(['searchContent', 'search'], [keyword, source.api_kind !== 'csp-plugin' && source.quick_search === 1, String(page)]),
      ));
      const items = toArray(result)
        .map((record) => normalizeMovieItem(source, record, getBaseUrl(source)))
        .filter((item): item is MovieItem => item !== null);
      return { items, page, hasMore: paginationHasMore(result, page, size, items.length) };
    },

    async getDetail(source, item): Promise<MovieDetail> {
      const result = normalizeSpiderResult(await invokeSpider(source, (call) =>
        call(['detailContent', 'detail'], [source.api_kind === 'csp-plugin' ? item.id : [item.id]]),
      ));
      const root = getRootRecord(result);
      const detailRecord = toArray(result)[0] ?? root;
      const title = readString(detailRecord.vod_name ?? detailRecord.name ?? detailRecord.title) ?? item.title;
      const episodes = parseScriptEpisodes(detailRecord);
      const rawPoster = readString(detailRecord.vod_pic ?? detailRecord.pic ?? detailRecord.poster);
      let posterUrl = item.posterUrl;
      if (rawPoster) {
        try {
          posterUrl = resolveSourceHttpUrl(rawPoster, getBaseUrl(source)).toString();
        } catch {
          // Keep the poster URL from the catalogue when the detail image URL is invalid.
        }
      }

      return {
        id: item.id,
        sourceId: source.id,
        sourceKey: source.site_key,
        title,
        posterUrl,
        overview: readString(detailRecord.vod_content ?? detailRecord.content ?? detailRecord.description),
        year: readString(detailRecord.vod_year ?? detailRecord.year) ?? item.year,
        aliases: readMovieAliases(detailRecord).aliases ?? item.aliases,
        ...readMovieFields(detailRecord),
        episodes,
      };
    },

    async getPlayback(source, episode): Promise<PlaybackResult> {
      const result = normalizeSpiderResult(await invokeSpider(source, (call) =>
        call(['playerContent', 'player', 'play'], [episode.lineName ?? episode.lineId ?? '', episode.url, []]),
      ));

      if (typeof result === 'string') {
        let url: URL;
        try {
          const base = getBaseUrl(source) ?? undefined;
          if (!/^https?:\/\//i.test(result) && !/^(?:\/|\.\.?\/)/.test(result)) {
            throw new Error('not an absolute or relative URL');
          }
          url = resolveSourceHttpUrl(result, base);
        } catch {
          throw new Error('JavaScript Spider 返回的播放地址不是有效的 HTTP/HTTPS URL。');
        }
        return resolveVodPayload(url.href, source, episode, undefined, configuredHeaders(source));
      }

      return resolveVodPayload(result, source, episode, getBaseUrl(source), configuredHeaders(source));
    },
  };
}
