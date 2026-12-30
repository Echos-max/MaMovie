import type {
  ParsedMovieSource,
  ParsedTvBoxConfig,
  TvBoxApiKind,
} from '../types/subscription';
import {
  cctvDramaApi, cctvDramaUrl, cctvLibraryApi, cctvLibraryUrl,
  isCctvDramaSubscription, isCctvLibrarySubscription,
} from './cctv-drama-source';
import { detectTvBoxVodType } from './source-adapters/tvbox-http-adapter';
import { resolveSourceHttpUrl } from './source-http-url';
import { downloadSpiderScript } from './source-adapters/script-download';
import { readPlaybackAdHosts, readPlaybackRules, readTvBoxParseServices } from './source-adapters/parse-services';
import { catPawBundleRevision, catPawSitePath, invokeCatPaw } from './script-runtimes/catpaw-runtime';
import { parseConfigJson } from './config-json';
import { readDepot } from './subscription-depot';
import { asCatalogConfig } from './jvm-catalog';
import { gunzipIfNeeded, tryDecodeBase64Config, unpackConfigText } from './config-crypto';

type JsonRecord = Record<string, unknown>;

const REQUEST_TIMEOUT_MS = 15000;
export const MAX_CONFIG_SIZE = 5 * 1024 * 1024;
const MAX_REMOTE_SCRIPT_SIZE = 2 * 1024 * 1024;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function readFlag(value: unknown, defaultValue = false): boolean {
  if (value === null || value === undefined) return defaultValue;
  return (
    value === true ||
    value === 1 ||
    value === '1' ||
    (typeof value === 'string' && value.toLowerCase() === 'true')
  );
}

function identifyApiKind(api: string, key = '', ext?: unknown): TvBoxApiKind {
  if (/^py_/i.test(api) && typeof ext === 'string' && /\.py(?:$|[?#])/i.test(ext.trim())) return 'python';
  if (/^csp_/i.test(api)) {
    return 'csp-plugin';
  }

  if (/^drpy_js_/i.test(key) || /(?:^|\/)drpy2?(?:\.min)?\.js(?:$|[?#])/i.test(api)) {
    return 'drpy';
  }

  if (/\.(?:js|mjs|cjs)(?:$|[?#])/i.test(api)) {
    return 'javascript';
  }

  if (/\.py(?:$|[?#])/i.test(api)) {
    return 'python';
  }

  if (/\.(?:jar|dex)(?:$|[?#])/i.test(api)) {
    return 'java-plugin';
  }

  if (/^https?:\/\//i.test(api)) {
    return 'http-api';
  }

  return 'unknown';
}

function isExcludedSource(
  key: string,
  name: string,
  api: string,
): boolean {
  const signature = `${key} ${name} ${api}`.toLowerCase();

  return (
    /^csp_(?:live(?:ai|_)|webdav(?:guard)?$|emby(?:diy)?(?:guard)?$|fakeai115shareguard$|soai[a-z0-9]*guard$|sokaka(?:guard)?$|alistguard$|push(?:guard)?$)/i.test(api) ||
    /panconfigguard|mypanguard/i.test(signature) ||
    /网盘|配置中心/.test(signature)
  );
}

export function decodeUtf8Bytes(bytes: Uint8Array): string {
  let encoded = '';
  for (let index = 0; index < bytes.length; index += 1) {
    encoded += `%${bytes[index].toString(16).padStart(2, '0')}`;
  }
  try {
    return decodeURIComponent(encoded);
  } catch {
    throw new Error('订阅内容不是有效的 UTF-8 文本。');
  }
}

function extractConfigText(bytes: Uint8Array): string {
  // 官方 iOS ConfigDecoder 同一顺序：gzip/zlib → 原生 `**` 图片封装 → 文本级解包。
  const raw = gunzipIfNeeded(bytes);
  // Inspect the raw byte stream first: image-wrapped configs may contain JPEG
  // bytes which are not valid UTF-8 before their ASCII marker.
  const binary = Array.from(raw, (byte) => String.fromCharCode(byte)).join('');
  const markerIndex = binary.lastIndexOf('**');
  if (markerIndex >= 0 && binary.length - markerIndex - 2 >= 16) {
    const encoded = binary.slice(markerIndex + 2).replace(/[^A-Za-z0-9+/=_-]/g, '');
    const decoded = tryDecodeBase64Config(encoded);
    if (decoded) return decoded.replace(/^\uFEFF/, '').trim();
  }

  const text = decodeUtf8Bytes(raw).replace(/^\uFEFF/, '').trim();
  const unpacked = unpackConfigText(text);
  if (unpacked !== text) return unpacked.replace(/^\uFEFF/, '').trim();
  if (text.startsWith('{') || text.startsWith('[') || text.startsWith('//') || text.startsWith('/*') || /^<(?:\?xml\b|rss\b)/i.test(text)) {
    return text;
  }
  if (text.startsWith('base64://') || text.startsWith('data:')) {
    const decoded = tryDecodeBase64Config(text);
    if (decoded) return decoded;
  }

  throw new Error('无法识别订阅格式。支持 TVBox 配置（含 2423...2324 加密、gzip）、JSON/XML 点播接口和远程 JS/Python Spider。');
}

async function validateRemoteSpiderUrl(url: URL) {
  return downloadSpiderScript(url, {
    Accept: 'application/javascript, text/javascript, text/x-python, text/plain, */*',
  }, '远程 Spider', MAX_REMOTE_SCRIPT_SIZE, REQUEST_TIMEOUT_MS);
}

async function readCatPawSubscription(bundle: URL, origin: URL): Promise<ParsedTvBoxConfig> {
  const response = await invokeCatPaw(bundle.href, origin.href, { operation: 'config' });
  const revision = isRecord(response) ? catPawBundleRevision(response.marcoBundleRevision) : undefined;
  const video = isRecord(response) && isRecord(response.video) ? response.video : null;
  if (!video || !Array.isArray(video.sites)) throw new Error('CatPawOpen 未返回点播配置。');
  const isConfigEntry = (entry: Record<string, unknown>) =>
    /配置中心|配置管理|config[\s_-]*center|^settings$/i.test(String(entry.key ?? '')) ||
    /配置中心|配置管理|config[\s_-]*center|^settings$/i.test(String(entry.name ?? ''));
  const settings = video.sites.flatMap(entry => {
    if (!isRecord(entry) || Number(entry.type) !== 3 || !isConfigEntry(entry)) return [];
    const path = catPawSitePath(entry.api);
    return path ? [path] : [];
  })[0];
  const sites = video.sites.flatMap(entry => {
    if (!isRecord(entry) || Number(entry.type) !== 3) return [];
    const path = catPawSitePath(entry.api);
    if (!path) return [];
    const key = readString(entry.key) ?? path;
    const name = readString(entry.name) ?? key;
    if (isConfigEntry(entry) || isExcludedSource(key, name, path) || /(?:网盘|直播|音乐|听书|CloudDrive)/i.test(key + name)) return [];
    return [{ ...entry, key, name, api: bundle.href, catPawOpen: path, catPawRevision: revision, catPawSettings: settings }];
  });
  if (!sites.length) throw new Error('CatPawOpen 未提供可导入的点播源。');
  return parseTvBoxConfig({ name: readString(video.name) ?? bundle.hostname, sites, parses: video.parses, ads: video.ads, rules: video.rules }, origin.href);
}

function parseRemoteSpiderUrl(url: URL): ParsedTvBoxConfig | null {
  const pathname = url.pathname;
  const extension = /\.(js|mjs|cjs|py)$/i.exec(pathname)?.[1]?.toLowerCase();
  if (!extension) return null;
  const apiKind: ParsedMovieSource['apiKind'] = extension === 'py' ? 'python' : 'javascript';
  const fileName = decodeURIComponent(pathname.split('/').pop() || `remote-spider.${extension}`);
  const generatedName = fileName.replace(/\.(?:js|mjs|cjs|py)$/i, '') || `远程 ${extension.toUpperCase()} Spider`;
  const siteKey = `remote-${extension}-${fileName.replace(/[^A-Za-z0-9_-]+/g, '-').slice(0, 48)}`;
  return {
    name: generatedName,
    yingxiaPorts: {},
    configOriginUrl: url.toString(),
    sites: [{
      siteKey,
      name: generatedName,
      api: url.toString(),
      siteType: 3,
      apiKind,
      searchable: true,
      quickSearch: true,
      filterable: true,
      ext: null,
      raw: { key: siteKey, name: generatedName, type: 3, api: url.toString(), searchable: 1, quickSearch: 1, filterable: 1 },
    }],
  };
}

export function parseTvBoxConfig(input: unknown, originUrl: string | null = null): ParsedTvBoxConfig {
  const depot = readDepot(input, originUrl);
  if (depot) throw depot;
  if (!isRecord(input)) {
    throw new Error('订阅内容不是有效的 JSON 对象。');
  }

  const configRoot = isRecord(input.data) && Array.isArray(input.data.sites)
    ? input.data
    : isRecord(input.config) && Array.isArray(input.config.sites)
      ? input.config
      : input;
  if (!Array.isArray(configRoot.sites)) {
    if (!originUrl || 'format' in input || 'configOriginUrl' in input) {
      const catalog = asCatalogConfig(input);
      if (catalog) return parseTvBoxConfig(catalog, originUrl);
    }
    throw new Error('配置中没有有效的 sites 数组。');
  }

  // Yingxia defines this as a subscription-level map, not a per-site field.
  // Keep only string values; resolve and protocol-check them against the final
  // response URL after fetchAndParseTvBoxConfig has followed redirects.
  const portsValue = configRoot.yingxiaPorts ?? input.yingxiaPorts;
  const yingxiaPorts: Record<string, string> = {};
  if (isRecord(portsValue)) {
    for (const [className, scriptUrl] of Object.entries(portsValue)) {
      const key = className;
      const value = typeof scriptUrl === 'string' && scriptUrl.length > 0
        ? scriptUrl
        : null;
      if (key.trim() && value !== null) yingxiaPorts[key] = value;
    }
  }

  const defaultJar = readString(configRoot.spider) ?? readString(input.spider);
  const sites: ParsedMovieSource[] = [];
  const usedKeys = new Set<string>();

  configRoot.sites.forEach((item, index) => {
    if (!isRecord(item)) {
      return;
    }

    let api = readString(item.api);
    if (!api) {
      return;
    }

    if (originUrl && !/\.(?:[cm]?js|py)(?:$|[?#])/i.test(api) && /^(?:[.]{1,2}\/|\/)/.test(api)) {
      try {
        const resolved = resolveSourceHttpUrl(api, originUrl);
        if (/^https?:$/.test(resolved.protocol)) api = resolved.toString();
      } catch { return; }
    }
    const originalKey = readString(item.key) ?? `site-${index + 1}`;
    const name = readString(item.name) ?? originalKey;

    if (item.type === 'live' || isExcludedSource(originalKey, name, api)) {
      return;
    }

    // 为重复 key 生成稳定的唯一内部标识。
    // 原始 key 仍完整保留在 raw JSON 中。
    let siteKey = originalKey;
    let suffix = 2;

    while (usedKeys.has(siteKey)) {
      siteKey = `${originalKey}__${suffix}`;
      suffix += 1;
    }

    usedKeys.add(siteKey);

    const apiKind = catPawSitePath(item.catPawOpen) ? 'catpaw' : identifyApiKind(api, originalKey, item.ext);
    sites.push({
      siteKey,
      name,
      api,
      siteType: typeof item.type === 'number' && Number.isFinite(item.type)
        ? item.type
        : typeof item.type === 'string' && /^\d+$/.test(item.type.trim())
          ? Number(item.type.trim())
          : null,
      apiKind,
      // TVBox's documented defaults are searchable=1 and quickSearch=1.
      // Explicit zero values remain disabled.
      searchable: readFlag(item.searchable, true),
      quickSearch: readFlag(item.quickSearch, true),
      filterable: readFlag(item.filterable),
      ext: item.ext ?? null,
      raw: apiKind === 'csp-plugin' && defaultJar && !readString(item.jar)
        ? { ...item, jar: defaultJar }
        : item,
    });
  });

  if (sites.length === 0) {
    throw new Error('配置中没有包含有效的影视资源站。');
  }

  return {
    name:
      readString(configRoot.name) ??
      readString(configRoot.title) ??
      readString(input.name) ??
      readString(input.title) ??
      readString(input.configName),
    sites,
    yingxiaPorts,
    configOriginUrl: originUrl,
    parseServices: readTvBoxParseServices(configRoot.parses ?? input.parses, originUrl ?? undefined),
    playbackAdHosts: readPlaybackAdHosts(configRoot.ads ?? input.ads),
    playbackRules: readPlaybackRules(configRoot.rules ?? input.rules),
  };
}

export function parseLocalTvBoxConfig(bytes: Uint8Array): ParsedTvBoxConfig {
  if (bytes.byteLength > MAX_CONFIG_SIZE) throw new Error('订阅文件超过 5 MB。');
  let text: string;
  try {
    text = extractConfigText(bytes).replace(/^\uFEFF/, '').trim()
      .replace(/^(?:\s*\/\/[^\r\n]*[\r\n])+/, '');
  } catch {
    throw new Error('请选择 UTF-8 编码的 TVBox JSON 订阅文件。');
  }
  let input: unknown;
  try {
    input = parseConfigJson(text);
  } catch {
    throw new Error('请选择 UTF-8 编码的 TVBox JSON 订阅文件。');
  }
  const origin = isRecord(input) ? readString(input.configOriginUrl) : null;
  if (!origin) return parseTvBoxConfig(input);
  const url = new URL(origin);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error('configOriginUrl 必须是 HTTP 或 HTTPS 配置地址。');
  }
  return parseTvBoxConfig(input, url.href);
}

export async function fetchAndParseTvBoxConfig(
  url: string,
): Promise<ParsedTvBoxConfig> {
  const normalizedUrl = url.trim();

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalizedUrl);
  } catch {
    throw new Error('订阅地址格式不正确。');
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('订阅地址只支持 HTTP 或 HTTPS。');
  }

  if (isCctvDramaSubscription(parsedUrl)) {
    return parseTvBoxConfig({
      name: '央视经典长剧',
      sites: [{ key: 'marco-cctv-drama', name: '央视经典长剧', api: cctvDramaApi, type: 3, searchable: 1 }],
    }, cctvDramaUrl);
  }
  if (isCctvLibrarySubscription(parsedUrl)) {
    return parseTvBoxConfig({
      name: '央视电视剧片库',
      sites: [{ key: 'marco-cctv-library', name: '央视电视剧片库', api: cctvLibraryApi, type: 3, searchable: 0, filterable: 1 }],
    }, cctvLibraryUrl);
  }

  if (/\.js\.md5$/i.test(parsedUrl.pathname)) {
    return readCatPawSubscription(parsedUrl, parsedUrl);
  }

  const directScript = parseRemoteSpiderUrl(parsedUrl);
  if (directScript) {
    const downloaded = await validateRemoteSpiderUrl(parsedUrl);
    if (directScript.sites[0].apiKind === 'javascript' && downloaded.script.includes('catServerFactory')) {
      return readCatPawSubscription(downloaded.url, parsedUrl);
    }
    return directScript;
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const response = await fetch(normalizedUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json, text/plain, */*',
      },
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`订阅请求失败，HTTP ${response.status}。`);
    }

    const contentLength = Number(
      response.headers.get('content-length') ?? 0,
    );

    if (contentLength > MAX_CONFIG_SIZE) {
      throw new Error('订阅文件超过 5 MB，暂不支持导入。');
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > MAX_CONFIG_SIZE) {
      throw new Error('订阅文件超过 5 MB，暂不支持导入。');
    }
    const text = extractConfigText(bytes).replace(/^\uFEFF/, '').trim();
    const normalizedText = text.replace(/^(?:\s*\/\/[^\r\n]*[\r\n])+/, '').trim();
    const originUrl = response.url || normalizedUrl;
    if (/^<(?:\?xml\b|rss\b)/i.test(normalizedText)) {
      if (detectTvBoxVodType(null, normalizedText) === 0) return directVodConfig(parsedUrl, originUrl, 0);
      throw new Error('此 XML 地址未返回可识别的点播目录。');
    }

    let json: unknown;
    try {
      json = parseConfigJson(normalizedText);
    } catch {
      throw new Error('订阅内容不是合法的 JSON 格式，或属于尚未支持的加密配置。');
    }

    if (isRecord(json) && (
      'sites' in json || (isRecord(json.data) && 'sites' in json.data) ||
      (isRecord(json.config) && 'sites' in json.config)
    )) return parseTvBoxConfig(json, originUrl);
    if (detectTvBoxVodType(json) === 1) return directVodConfig(parsedUrl, originUrl, 1);
    return parseTvBoxConfig(json, originUrl);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('订阅请求超时，请稍后重试。');
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function directVodConfig(requested: URL, originUrl: string, type: 0 | 1): ParsedTvBoxConfig {
  const url = new URL(originUrl);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('无效的点播接口地址。');
  for (const key of ['ac', 'pg', 'wd', 'ids', 't', 'play', 'flag']) url.searchParams.delete(key);
  url.hash = '';
  const name = requested.hostname;
  return parseTvBoxConfig({
    name,
    sites: [{ key: 'direct-vod', name, api: url.href, type, searchable: 1 }],
  }, originUrl);
}
