import type { MovieSourceRecord } from '../../types/subscription';

const root = 'https://local-spider.invalid/__ext__/';
export const zipExtUrl = (path: string) => root + path.split('/').map(encodeURIComponent).join('/');

export function zipExtSegments(url: string): string[] {
  if (!url.startsWith(root)) throw new Error('无效的 ZIP ext 附件地址。');
  const parts = url.slice(root.length).split('/').map(decodeURIComponent);
  if (parts.some(part => !part || part === '.' || part === '..' || /[\/\\:\x00-\x1f]/.test(part))) {
    throw new Error('无效的 ZIP ext 附件路径。');
  }
  return parts;
}

export function readZipExtFileIds(source: MovieSourceRecord): Record<string, number> {
  try {
    const files: unknown = JSON.parse(source.raw_json)?.marcoPackageExtFiles;
    if (files && typeof files === 'object' && !Array.isArray(files)) {
      return Object.fromEntries(Object.entries(files).filter(([url, id]) => url.startsWith(root) && Number.isSafeInteger(id) && id > 0));
    }
  } catch { /* Older subscriptions may not have attachments. */ }
  return {};
}

export function resolveZipExtConfig(config: string, files: Record<string, string>): string {
  if (Object.hasOwn(files, config)) return files[config];
  let parsed: unknown;
  try { parsed = JSON.parse(config); } catch { return config; }
  let changed = false;
  function resolve(value: unknown, depth = 0): unknown {
    if (depth > 32) return value;
    if (typeof value === 'string' && Object.hasOwn(files, value)) {
      changed = true;
      return files[value];
    }
    if (Array.isArray(value)) return value.map(item => resolve(item, depth + 1));
    if (value && typeof value === 'object') {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, resolve(item, depth + 1)]));
    }
    return value;
  }
  const result = resolve(parsed);
  return changed ? JSON.stringify(result) : config;
}

export function readZipExtAssets(source: MovieSourceRecord): Record<string, string> {
  try {
    const assets: unknown = JSON.parse(source.raw_json)?.marcoPackageExt;
    if (assets && typeof assets === 'object' && !Array.isArray(assets)) return assets as Record<string, string>;
    return {};
  }
  catch { return {}; }
}

export function readZipExt(source: MovieSourceRecord, value: unknown, required = true): string | undefined {
  if (typeof value !== 'string' || !value.startsWith(root)) return;
  const assets = readZipExtAssets(source);
  if (Object.hasOwn(assets, value) && typeof assets[value] === 'string') return assets[value];
  if (required) throw new Error('ZIP 内的 ext 附件不存在，或不是文本附件。');
}

export async function installZipExt(source: MovieSourceRecord, execute: (code: string) => Promise<unknown>) {
  const assets = readZipExtAssets(source);
  if (!Object.keys(assets).length) return;
  await execute('globalThis.__marcoZipExt = Object.create(null);');
  for (const [url, body] of Object.entries(assets)) {
    if (!url.startsWith(root) || typeof body !== 'string') continue;
    const key = JSON.stringify(url);
    await execute('globalThis.__marcoZipExt[' + key + '] = "";');
    for (let start = 0; start < body.length; start += 64 * 1024) {
      await execute('globalThis.__marcoZipExt[' + key + '] += ' + JSON.stringify(body.slice(start, start + 64 * 1024)) + ';');
    }
  }
  await execute(String.raw`
    (() => {
      const fetchRemote = globalThis.__marcoNativeRequest;
      globalThis.__marcoNativeRequest = (url, options) => {
        if (!String(url).startsWith('https://local-spider.invalid/__ext__/')) return fetchRemote(url, options);
        const body = globalThis.__marcoZipExt[url];
        const method = String(options?.method || 'GET').toUpperCase();
        const status = method !== 'GET' && method !== 'HEAD' ? 405 : typeof body === 'string' ? 200 : 404;
        return {ok: status === 200, status, url, body: status === 200 && method === 'GET' ? body : '',
          headers: {'content-type': 'text/plain; charset=utf-8'}};
      };
    })();`);
}
