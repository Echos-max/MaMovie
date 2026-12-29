import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import type { CspPortAdapter } from './csp-port-registry';
import { tvboxHttpAdapter } from './tvbox-http-adapter';

function viaHttp(mapped: MovieSourceRecord, allowed?: Set<string>): CspPortAdapter {
  return {
    getCapabilities: () => tvboxHttpAdapter.getCapabilities(mapped),
    getCategories: async () => {
      const categories = await tvboxHttpAdapter.getCategories!(mapped);
      return allowed ? categories.filter(category => allowed.has(category.id)) : categories;
    },
    getFilters: (_, key) => allowed ? [] : tvboxHttpAdapter.getFilters!(mapped, key),
    getCatalog: (_, query) => {
      if (!allowed) return tvboxHttpAdapter.getCatalog!(mapped, query);
      const categoryId = query.categoryId || '1';
      if (!allowed.has(categoryId)) throw new Error('该分类未在本片源开放。');
      return tvboxHttpAdapter.getCatalog!(mapped, { ...query, categoryId });
    },
    search: (_, query) => tvboxHttpAdapter.search!(mapped, query),
    getDetail: (_, item) => tvboxHttpAdapter.getDetail!(mapped, item),
    getPlayback: (_, episode) => tvboxHttpAdapter.getPlayback!(mapped, episode),
  };
}

const animeCategories = new Set(['1', '2', '3', '4', '5']);
/** Honor explicit endpoints and recognizable MacCMS paths. Never guess a feed from a home page. */
export function configuredCspPort(source: MovieSourceRecord): CspPortAdapter | undefined {
  try {
    const ext = JSON.parse(source.ext_json ?? 'null');
    if (!ext && /^csp_(?:AnimeAiMoDu|MoDuAnime)(?:Guard)?$/i.test(source.api.trim())) {
      return viaHttp({
        ...source, api: 'https://caiji.moduapi.cc/api.php/provide/vod/', site_type: 1,
        api_kind: 'http-api', ext_json: null, raw_json: '{}',
        catalog_mode: 'detail', allowed_category_ids: [...animeCategories],
      }, animeCategories);
    }
    const config = typeof ext === 'string' ? { api: ext } : ext;
    if (!config || typeof config !== 'object' || Array.isArray(config)) return;
    const entry = config.api ?? config.url;
    if (typeof entry !== 'string' || !entry.trim()) return;
    const url = resolveSourceHttpUrl(entry, source.subscription_config_origin_url);
    if (url.username || url.password) return;
    const protocol = String(config.protocol ?? '').toLowerCase();
    const macCms = /\/(?:[a-z0-9_-]+\.php\/)?provide\/vod(?:\/at\/(?:xml|json))?\/?$/i.test(url.pathname);
    if (protocol && !['tvbox', 'maccms', 't4'].includes(protocol)) return;
    if (!protocol && !macCms) return;
    const inputType = config.type ?? (protocol === 't4' ? 4 : /\/at\/xml\/?$/i.test(url.pathname) ? 0 : 1);
    const type = typeof inputType === 'string' && /^[0124]$/.test(inputType.trim()) ? Number(inputType) : inputType;
    if (type !== 0 && type !== 1 && type !== 2 && type !== 4) return;
    const raw = JSON.parse(source.raw_json || '{}');
    const original = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
    const param = type === 4 ? config.ext ?? null : null;
    return viaHttp({
      ...source, api: url.toString(), api_kind: 'http-api', site_type: type,
      ext_json: param === null ? null : JSON.stringify(param),
      raw_json: JSON.stringify({ ext: param, t4Mode: config.t4Mode, headers: config.headers ?? config.header ?? original.headers ?? original.header }),
    });
  } catch {
    return;
  }
}
