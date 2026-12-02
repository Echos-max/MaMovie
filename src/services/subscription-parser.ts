import type {
  ParsedMovieSource,
  ParsedTvBoxConfig,
  TvBoxApiKind,
} from '../types/subscription';

type JsonRecord = Record<string, unknown>;

const MAX_CONFIG_SIZE = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15000;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0
    ? value.trim()
    : null;
}

function readFlag(value: unknown): boolean {
  return (
    value === true ||
    value === 1 ||
    value === '1' ||
    (typeof value === 'string' && value.toLowerCase() === 'true')
  );
}

function identifyApiKind(api: string): TvBoxApiKind {
  if (/^csp_/i.test(api)) {
    return 'csp-plugin';
  }

  if (/^drpy_js_/i.test(api)) {
    return 'javascript';
  }

  if (/\.(?:js|mjs|cjs)(?:$|[?#])/i.test(api)) {
    return 'javascript';
  }

  if (/\.py(?:$|[?#])/i.test(api)) {
    return 'python';
  }

  if (/\.jar(?:$|[?#])/i.test(api)) {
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
    /panconfigguard|mypanguard/i.test(signature) ||
    /网盘|配置中心/.test(signature)
  );
}

export function parseTvBoxConfig(input: unknown): ParsedTvBoxConfig {
  if (!isRecord(input)) {
    throw new Error('订阅内容不是有效的 JSON 对象。');
  }

  if (!Array.isArray(input.sites)) {
    throw new Error('配置中没有有效的 sites 数组。');
  }

  const sites: ParsedMovieSource[] = [];
  const usedKeys = new Set<string>();

  input.sites.forEach((item, index) => {
    if (!isRecord(item)) {
      return;
    }

    const api = readString(item.api);
    if (!api) {
      return;
    }

    const originalKey = readString(item.key) ?? `site-${index + 1}`;
    const name = readString(item.name) ?? originalKey;

    if (isExcludedSource(originalKey, name, api)) {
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

    sites.push({
      siteKey,
      name,
      api,
      siteType:
        typeof item.type === 'number' && Number.isFinite(item.type)
          ? item.type
          : null,
      apiKind: identifyApiKind(api),
      searchable: readFlag(item.searchable),
      quickSearch: readFlag(item.quickSearch),
      filterable: readFlag(item.filterable),
      ext: item.ext ?? null,
      raw: item,
    });
  });

  if (sites.length === 0) {
    throw new Error('配置中没有包含有效的影视资源站。');
  }

  return {
    name:
      readString(input.name) ??
      readString(input.title) ??
      readString(input.configName),
    sites,
  };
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

    const text = await response.text();

    if (text.length > MAX_CONFIG_SIZE) {
      throw new Error('订阅文件超过 5 MB，暂不支持导入。');
    }

    let json: unknown;

    try {
      json = JSON.parse(text);
    } catch {
      throw new Error('订阅内容不是合法的 JSON 格式。');
    }

    return parseTvBoxConfig(json);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new Error('订阅请求超时，请稍后重试。');
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}