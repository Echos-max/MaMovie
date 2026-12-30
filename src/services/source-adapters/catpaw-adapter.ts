import type { MovieSourceAdapter } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { catPawBundleRevision, catPawRuntimeAvailable, catPawSitePath, invokeCatPaw } from '../script-runtimes/catpaw-runtime';
import { resolveSourceHttpUrl } from '../source-http-url';
import { createCatVodOperations } from './javascript-spider-adapter';

export function catPawSettingsSite(source: MovieSourceRecord) {
  if (source.api_kind !== 'catpaw') return;
  try { return catPawSitePath(JSON.parse(source.raw_json).catPawSettings); } catch { return; }
}

export async function resolveCatPawSettings(source: MovieSourceRecord): Promise<string> {
  const site = catPawSettingsSite(source);
  if (!site) throw new Error('此 CatPawOpen 订阅没有声明配置中心。');
  const raw = JSON.parse(source.raw_json);
  const revision = catPawBundleRevision(raw.catPawRevision);
  const result = await invokeCatPaw(source.api, source.subscription_config_origin_url ?? source.api, {
    operation: 'settings', site, revision,
  });
  try {
    const url = new URL((result as { url?: string } | null)?.url ?? '');
    if (url.protocol === 'http:' && url.hostname === '127.0.0.1' && Number(url.port) > 1023 &&
        !url.username && !url.password && /^\/(?:website|config)(?:\/|$)/.test(url.pathname)) return url.href;
  } catch { /* The bundle may return no settings page. */ }
  throw new Error('CatPawOpen 没有返回本机配置页面。');
}

const operations = createCatVodOperations(async (source, run) => {
  const raw = JSON.parse(source.raw_json);
  const site = catPawSitePath(raw.catPawOpen);
  const revision = catPawBundleRevision(raw.catPawRevision);
  if (!site) throw new Error('CatPawOpen 点播入口无效。');
  const send = (operation: string, params: Record<string, unknown> = {}) =>
    invokeCatPaw(source.api, source.subscription_config_origin_url ?? source.api, { site, operation, params, revision });
  return run(async ([method], args) => {
    switch (method) {
      case 'homeContent': return send('home');
      case 'categoryContent': return send('category', { id: args[0], page: Number(args[1]), filter: true, filters: args[3] });
      case 'searchContent': return send('search', { wd: args[0], quick: args[1], page: Number(args[2]) });
      case 'detailContent': return send('detail', { id: Array.isArray(args[0]) ? args[0][0] : args[0] });
      case 'playerContent': return send('play', { flag: args[0], id: args[1] });
      default: throw new Error('Spider method not implemented: ' + method);
    }
  });
}, source => resolveSourceHttpUrl(source.api));

export const catPawAdapter: MovieSourceAdapter = {
  id: 'catpaw',
  supports: source => source.api_kind === 'catpaw',
  getCapabilities: source => {
    const status = catPawRuntimeAvailable()
      ? { status: 'supported' as const, reason: null }
      : { status: 'pending' as const, reason: '当前安装包未包含 CatPawOpen Node 运行时。' };
    return { catalog: status, detail: status, playback: status,
      search: source.searchable === 1 ? status : { status: 'unsupported', reason: '片源未开启搜索。' } };
  },
  ...operations,
};
