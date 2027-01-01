import { zipScriptTextPath } from './source-adapters/zip-script-modules';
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
import { readMediaPlaylist, type MediaPlaylist } from './media-playlist';
import { playlistHeaders, splitPlaylistAddress } from './playlist-headers';
import { requestSubscription, sourceFileUrl, subscriptionUserAgent } from './subscription-http';
import { fetchTelegramPreview, telegramChannel } from './telegram-channel';
import { readDepot } from './subscription-depot';
import { asCatalogConfig } from './jvm-catalog';
import { gunzipIfNeeded, tryDecodeBase64Config, unpackConfigText } from './config-crypto';
import { MAX_SUBSCRIPTION_ZIP_SIZE, readSubscriptionZip } from './subscription-zip';
import { decodeTextDocument, isZipBundle } from './config-decoder';
import { zipExtUrl } from './source-adapters/zip-ext';
import { archiveDeclaration } from './source-adapters/csp-archive';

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

  if (/\.(?:jar|dex)(?:$|[?#])/i.test(archiveDeclaration(api)?.address ?? '')) {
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
    /配置中心/.test(signature)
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
  if (text.startsWith('{') || text.startsWith('[') || text.startsWith('//') || text.startsWith('/*') ||
      /^<(?:\?xml\b|rss\b|feed\b)/i.test(text) || /^#EXTM3U\b/i.test(text) || /,\s*(?:#genre#|https?:\/\/)/i.test(text)) {
    return text;
  }
  if (text.startsWith('base64://') || text.startsWith('data:')) {
    const decoded = tryDecodeBase64Config(text);
    if (decoded) return decoded;
  }

  throw new Error('无法识别订阅格式。支持 TVBox、多仓、JSON/XML 点播、JS/Python、M3U/TXT 和视频 RSS。');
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
  if (!revision || !video || !Array.isArray(video.sites)) throw new Error('CatPawOpen 未返回可验证的点播配置，请升级运行时或重新导入。');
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

function playlistSource(
  siteKey: string, name: string, api: string, playlist?: MediaPlaylist, headers?: Record<string, string>,
): ParsedMovieSource {
  return {
    siteKey, name, api, siteType: null, apiKind: 'media-playlist',
    searchable: true, quickSearch: true, filterable: false, ext: null,
    raw: { key: siteKey, name, api, playlist, playlistHeaders: headers },
  };
}

function embeddedPlaylists(root: JsonRecord, origin: string | null) {
  if (!Array.isArray(root.lives)) return [];
  const seen = new Set<string>();
  return root.lives.flatMap(entry => {
    if (!isRecord(entry)) return [];
    const reference = readString(entry.url);
    if (!reference) return [];
    const input = splitPlaylistAddress(reference);
    if (/\.(?:js|mjs|cjs|py)(?:[?#]|$)/i.test(input.address)) return [];
    try {
      const url = resolveSourceHttpUrl(input.address, origin);
      if (url.username || url.password) return [];
      const name = readString(entry.name) ?? url.hostname;
      const key = readString(entry.key) ?? `${name}:${url.host}${url.pathname}`;
      const headers = { ...input.headers, ...playlistHeaders({ 'User-Agent': entry.ua }), ...playlistHeaders(entry.header ?? entry.headers) };
      const identity = JSON.stringify([url.href, Object.entries(headers).sort(([a], [b]) => a.localeCompare(b))]);
      if (seen.has(identity)) return [];
      seen.add(identity);
      return [playlistSource('live-list:' + key, name, url.href, undefined, headers)];
    } catch { return []; }
  });
}

export function parseTvBoxConfig(input: unknown, originUrl: string | null = null): ParsedTvBoxConfig {
  const normalized = Array.isArray(input) && input.some(item => isRecord(item) && readString(item.api))
    ? { sites: input }
    : isRecord(input) && readString(input.api) && !('sites' in input)
      ? { sites: [input] }
      : input;
  const depot = readDepot(normalized, originUrl);
  if (depot) throw depot;
  if (!isRecord(normalized)) {
    throw new Error('订阅内容不是有效的 JSON 对象。');
  }

  const document = normalized;
  const roots = [document, document.data, document.config, document.video].filter(isRecord);
  const configRoot = roots.find(entry => Array.isArray(entry.sites)) ??
    roots.find(entry => Array.isArray(entry.lives));
  if (!configRoot) {
    if (!originUrl || 'format' in document || 'configOriginUrl' in document) {
      const catalog = asCatalogConfig(document);
      if (catalog) return parseTvBoxConfig(catalog, originUrl);
    }
    throw new Error('配置中没有有效的 sites 数组。');
  }

  // Yingxia defines this as a subscription-level map, not a per-site field.
  // Keep only string values; resolve and protocol-check them against the final
  // response URL after fetchAndParseTvBoxConfig has followed redirects.
  const portsValue = configRoot.yingxiaPorts ?? document.yingxiaPorts;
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

  const defaultJar = readString(configRoot.spider) ?? readString(document.spider);
  const sites: ParsedMovieSource[] = [];
  const usedKeys = new Set<string>();

  const sourceRows: unknown[] = Array.isArray(configRoot.sites) ? configRoot.sites : [];
  sourceRows.forEach((item, index) => {
    if (!isRecord(item)) {
      return;
    }

    let api = readString(item.api);
    if (!api) {
      return;
    }

    const siteType = typeof item.type === 'number' && Number.isFinite(item.type)
      ? item.type
      : typeof item.type === 'string' && /^\d+$/.test(item.type.trim()) ? Number(item.type.trim()) : null;
    const relativeHttpApi = siteType !== null && [0, 1, 2, 4].includes(siteType) &&
      !/^[a-z][a-z\d+.-]*:/i.test(api) && !/^csp_/i.test(api);
    if (originUrl && !/\.(?:[cm]?js|py)(?:$|[?#])/i.test(api) && (/^(?:[.]{1,2}\/|\/)/.test(api) || relativeHttpApi)) {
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
      siteType,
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

  const playlistRoot = Array.isArray(configRoot.lives) ? configRoot : document;
  for (const site of embeddedPlaylists(playlistRoot, originUrl)) {
    while (usedKeys.has(site.siteKey)) site.siteKey += '_';
    usedKeys.add(site.siteKey);
    sites.push(site);
  }

  if (sites.length === 0) {
    throw new Error('配置中没有包含有效的影视资源站。');
  }

  return {
    name:
      readString(configRoot.name) ??
      readString(configRoot.title) ??
      readString(document.name) ??
      readString(document.title) ??
      readString(document.configName),
    sites,
    yingxiaPorts,
    configOriginUrl: originUrl,
    parseServices: readTvBoxParseServices(configRoot.parses ?? document.parses, originUrl ?? undefined),
    playbackAdHosts: readPlaybackAdHosts(configRoot.ads ?? document.ads),
    playbackRules: readPlaybackRules(configRoot.rules ?? document.rules),
  };
}

function playlistConfig(text: string, origin: string | null, headers?: Record<string, string>): ParsedTvBoxConfig | null {
  const playlist = readMediaPlaylist(text, origin);
  if (!playlist) return null;
  if (!playlist.entries.length) throw new Error('列表中没有可播放的 HTTP 视频。RSS/Atom 需要提供视频附件。');
  const name = playlist.name || (playlist.live ? '直播列表' : '视频 RSS');
  return {
    name,
    sites: [playlistSource('media-list', name, origin ?? 'local-media-list', playlist, headers)],
    yingxiaPorts: {},
    configOriginUrl: origin,
  };
}

export function parseLocalTvBoxConfig(bytes: Uint8Array, remoteOrigin?: string): ParsedTvBoxConfig {
  const zipped = isZipBundle(bytes);
  if (bytes.byteLength > (zipped ? MAX_SUBSCRIPTION_ZIP_SIZE : MAX_CONFIG_SIZE)) {
    throw new Error(zipped ? '订阅 ZIP 超过 16 MB。' : '订阅文件超过 5 MB。');
  }
  const zip = readSubscriptionZip(bytes, MAX_CONFIG_SIZE);
  const configBytes = zip?.config ?? bytes;
  let text: string;
  try {
    text = extractConfigText(configBytes).replace(/^\uFEFF/, '').trim()
      .replace(/^(?:\s*\/\/[^\r\n]*[\r\n])+/, '');
  } catch {
    throw new Error('请选择 UTF-8 编码的 JSON、M3U、TXT 或视频 RSS/Atom 订阅文件。');
  }
  const playlist = playlistConfig(text, remoteOrigin ?? null);
  if (playlist) return playlist;
  let input: unknown;
  try {
    input = parseConfigJson(text);
  } catch {
    throw new Error('请选择 UTF-8 编码的 TVBox、M3U、TXT 或视频 RSS 文件。');
  }
  const origin = remoteOrigin ?? (isRecord(input) ? readString(input.configOriginUrl) : null);
  const url = origin ? new URL(origin) : null;
  if (url && (!/^https?:$/.test(url.protocol) || url.username || url.password)) {
    throw new Error('configOriginUrl 必须是 HTTP 或 HTTPS 配置地址。');
  }
  const config = parseTvBoxConfig(input, url?.href);
  if (zip) bindPackageMembers(config, zip);
  return config;
}

function bindPackageMembers(config: ParsedTvBoxConfig, zip: NonNullable<ReturnType<typeof readSubscriptionZip>>) {
  const members = new Map<string, Uint8Array>();
  const archives = new Map<string, Uint8Array>();
  let expanded = 0;
  let scriptSize = 0;
  const read = (reference: unknown, limit: number, fromPath?: string) => {
    if (typeof reference !== 'string') return;
    const asset = zip.get(reference.trim(), limit, fromPath);
    if (!asset) return;
    if (!members.has(asset.path)) {
      expanded += asset.bytes.length;
      if (expanded > 32 * 1024 * 1024) throw new Error('订阅 ZIP 引用的资源解压后超过 32 MB。');
      members.set(asset.path, asset.bytes);
    }
    return asset;
  };
  const script = (reference: unknown, runtime: 'javascript' | 'python') => {
    const extension = runtime === 'python' ? /\.py$/i : /\.(?:js|mjs|cjs)$/i;
    if (typeof reference !== 'string' || !extension.test(reference.trim())) return;
    const asset = read(reference, 2 * 1024 * 1024);
    if (!asset) return;
    const text = decodeUtf8Bytes(asset.bytes).replace(/^\uFEFF/, '');
    if (!text.trim() || /^\s*<(?:!doctype|html)\b/i.test(text)) throw new Error('ZIP 中的脚本内容无效。');
    return { name: asset.path.split('/').at(-1)!, path: asset.path, text };
  };
  let attachmentSize = 0;
  for (const site of config.sites) {
    if (site.apiKind === 'csp-plugin' || site.apiKind === 'java-plugin') {
      const declaration = archiveDeclaration(site.apiKind === 'java-plugin' ? site.raw.api : site.raw.jar);
      const asset = declaration && read(declaration.address, MAX_SUBSCRIPTION_ZIP_SIZE);
      if (asset) {
        archives.set(asset.path, asset.bytes);
        site.packagedArchive = asset.path;
      }
    }
    const declaration = isRecord(site.raw.script) ? site.raw.script : null;
    const runtime = declaration?.runtime ?? site.apiKind;
    const entry = declaration?.url ?? site.raw.api;
    if (runtime === 'drpy') {
      const rule = script(declaration?.rule ?? site.ext, 'javascript');
      const engine = rule && script(entry, 'javascript');
      if (rule && engine) site.packagedScript = { ...rule, runtime: 'drpy', engine: engine.text, enginePath: engine.path };
    } else if (runtime === 'javascript' || runtime === 'python') {
      const pythonExt = !declaration && /^py_/i.test(site.api);
      const file = script(pythonExt ? site.ext : entry, runtime);
      if (file) site.packagedScript = { ...file, runtime, ext: pythonExt ? undefined : declaration?.ext ?? site.ext };
    }
    if (site.packagedScript) {
      scriptSize += site.packagedScript.text.length + (site.packagedScript.engine?.length ?? 0);
      if (scriptSize > 16 * 1024 * 1024) throw new Error('ZIP 中的脚本绑定超过大小限制。');
    }
    const attachments: Record<string, string> = Object.create(null);
    const attachmentFiles: Record<string, string> = Object.create(null);
    function bindExt(value: unknown, fromPath?: string, depth = 0): unknown {
      if (depth > 24) return value;
      if (Array.isArray(value)) return value.map(item => bindExt(item, fromPath, depth + 1));
      if (isRecord(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) =>
        [key, bindExt(item, fromPath, depth + 1)]));
      if (typeof value !== 'string' || !value || value.length > 512) return value;
      const asset = read(value, MAX_SUBSCRIPTION_ZIP_SIZE, fromPath);
      if (!asset) return value;
      const key = zipExtUrl(asset.path);
      if (Object.hasOwn(attachmentFiles, key)) return key;
      attachmentFiles[key] = asset.path;
      archives.set(asset.path, asset.bytes);
      if (/\.(?:bin|dex|jar|so|zip|png|jpe?g|gif|webp|pdf|db|sqlite3?)$/i.test(asset.path) ||
          asset.bytes.length > 2 * 1024 * 1024) return key;
      let body: string;
      try { body = decodeTextDocument(asset.bytes); } catch { return key; }
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(body)) return key;
      attachments[key] = body;
      if (/^\s*[\[{]/.test(body)) {
        let decoded: unknown;
        try { decoded = parseConfigJson(body); } catch { /* Preserve non-JSON text. */ }
        if (decoded !== undefined) body = JSON.stringify(bindExt(decoded, asset.path, depth + 1));
      }
      attachmentSize += body.length;
      if (attachmentSize > 24 * 1024 * 1024) throw new Error('ZIP 中的 ext 附件绑定超过大小限制。');
      attachments[key] = body;
      return key;
    }
    const extIsEntry = site.packagedScript && (site.apiKind === 'drpy' || /^py_/i.test(site.api));
    if (!extIsEntry) site.ext = bindExt(site.ext);
    if (site.packagedScript) site.packagedScript.ext = bindExt(site.packagedScript.ext);
    if (declaration && !site.packagedScript) site.raw = { ...site.raw, script: { ...declaration, ext: bindExt(declaration.ext) } };
    if (Object.keys(attachmentFiles).length) {
      site.packagedExt = attachments;
      site.packagedExtFiles = attachmentFiles;
      site.raw = { ...site.raw, ext: site.ext };
    }
  }
  if (archives.size) config.packageArchives = archives;
  if (config.sites.some(site => site.packagedScript)) {
    const files: Record<string, string> = Object.create(null);
    let remaining = 8 * 1024 * 1024;
    for (const path of zip.paths.filter(path => zipScriptTextPath.test(path))) {
      const asset = zip.readPath(path, Math.min(remaining, 2 * 1024 * 1024))!;
      remaining -= asset.bytes.length;
      files[path] = decodeUtf8Bytes(asset.bytes).replace(/^\uFEFF/, '');
    }
    config.packageScriptFiles = files;
  }
}

export async function fetchAndParseTvBoxConfig(
  url: string,
): Promise<ParsedTvBoxConfig> {
  const input = splitPlaylistAddress(url.trim());
  const normalizedUrl = input.address;

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalizedUrl);
  } catch {
    throw new Error('订阅地址格式不正确。');
  }

  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('订阅地址只支持 HTTP 或 HTTPS。');
  }

  const channel = telegramChannel(parsedUrl);
  if (channel) {
    const posts = await fetchTelegramPreview(channel);
    if (!posts.length) throw new Error('这个 Telegram 频道的公开网页预览没有可读帖子。');
    const api = `https://t.me/${channel}`;
    const name = `Telegram @${channel}`;
    const siteKey = `telegram:${channel}`;
    return {
      name, configOriginUrl: api, yingxiaPorts: {},
      sites: [{
        siteKey, name, api, siteType: null, apiKind: 'telegram',
        searchable: true, quickSearch: true, filterable: false, ext: null,
        raw: { key: siteKey, name, api },
      }],
    };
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
    const origin = sourceFileUrl(parsedUrl);
    return readCatPawSubscription(origin, origin);
  }

  const directScript = parseRemoteSpiderUrl(parsedUrl);
  if (directScript) {
    const downloaded = await validateRemoteSpiderUrl(parsedUrl);
    if (directScript.sites[0].apiKind === 'javascript' && downloaded.script.includes('catServerFactory')) {
      return readCatPawSubscription(downloaded.url, parsedUrl);
    }
    directScript.configOriginUrl = downloaded.url.href;
    directScript.sites[0].api = downloaded.url.href;
    directScript.sites[0].raw.api = downloaded.url.href;
    return directScript;
  }

  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT_MS,
  );

  try {
    const { bytes, origin: originUrl } = await requestSubscription(parsedUrl, {
      Accept: 'application/json, text/plain, */*',
      'User-Agent': subscriptionUserAgent,
      ...input.headers,
    }, controller.signal, MAX_SUBSCRIPTION_ZIP_SIZE);
    if (isZipBundle(bytes)) return parseLocalTvBoxConfig(bytes, originUrl);
    if (bytes.byteLength > MAX_CONFIG_SIZE) throw new Error('订阅文件超过 5 MB。');
    const text = extractConfigText(bytes).replace(/^\uFEFF/, '').trim();
    const normalizedText = text.replace(/^(?:\s*\/\/[^\r\n]*[\r\n])+/, '').trim();
    const playlist = playlistConfig(normalizedText, originUrl, input.headers);
    if (playlist) return playlist;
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
