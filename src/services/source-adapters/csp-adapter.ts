import { declarativePort } from './declarative-csp-port';
import { xbpqPort } from './xbpq-csp-port';
import { configuredCspPort } from './configured-csp-port';
import { publicPort } from './public-csp-ports';
import { hanxiaoquanPort } from './hanxiaoquan-csp-port';
import { macCmsHtmlPort } from './maccms-html-port';
import type { MovieSourceRecord } from '../../types/subscription';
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
import { getCspPort, getCspPortMissingReason, type CspPortAdapter } from './csp-port-registry';
import { resolveYingxiaPortScriptUrl } from './yingxia-port-manifest';
import { bundledCspPort } from './csp-jvm-port';
import { cspJvmUnavailableReason } from './csp-jvm-plugins';
import { gatewayCspPort } from './gateway-csp-port';
import { isCspJarId, withCspJarFallback } from './csp-lite-fallback';

let runtimeProbe: (() => boolean) | undefined;
export function setCspScriptRuntimeProbe(probe: () => boolean) { runtimeProbe = probe; }

function resolvePort(source: MovieSourceRecord) {
  // A manual choice is sticky. Do not silently move episode ids or private parameters to a different host.
  if (source.csp_route === 'jvm') return bundledCspPort(source);
  if (source.csp_route === 'gateway') return gatewayCspPort(source);
  const local = getCspPort(source);
  if (local) return local;
  const api = resolveYingxiaPortScriptUrl(source);
  const independent = configuredCspPort(source) ?? xbpqPort(source) ?? declarativePort(source) ?? macCmsHtmlPort(source) ?? publicPort(source);
  const catalogFallback = /^csp_WexAiHanXiaoQuan(?:Guard)?$/i.test(source.api.trim()) ? hanxiaoquanPort : undefined;
  if (source.csp_route === 'builtin') return independent ?? catalogFallback;
  if (!api) {
    if (independent?.getCapabilities(source).catalog.status === 'supported') return independent;
    // This specific plugin builds its API base from ext. A subscription with
    // no ext can still use the public catalog and later match a playable source.
    if (catalogFallback && /^(?:null|""|\{\s*\}|\[\s*\])?$/.test(source.ext_json?.trim() ?? '')) {
      return catalogFallback;
    }
    return bundledCspPort(source) ?? gatewayCspPort(source) ?? independent ?? catalogFallback;
  }
  // Select before calling any operation: don't route remote item IDs into a
  // different implementation midway through a detail/playback chain.
  const runtimeReady = !runtimeProbe || runtimeProbe();
  const native = bundledCspPort(source);
  if (!runtimeReady) {
    if (independent?.getCapabilities(source).catalog.status === 'supported') return independent;
    if (native) return withCspJarFallback(native, native, true);
    const alternative = gatewayCspPort(source) ?? catalogFallback;
    if (alternative) return alternative;
  }
  const remote = { ...source, api };
  const adapter = async () => (await import('./javascript-spider-adapter')).javascriptSpiderAdapter;
  const available = { status: 'supported' as const, reason: '映匣远程脚本适配已接入，具体脚本需运行验证。' };
  const port: Required<CspPortAdapter> = {
    getCapabilities: () => {
      if (runtimeProbe && !runtimeProbe()) {
        const pending = {status:'pending' as const,reason:'当前安装包未包含 QuickJS 原生模块；映匣移植脚本需要新的 iOS Development Build。'};
        return {catalog:pending,detail:pending,playback:pending,search:pending};
      }
      return {catalog: available, detail: available, playback: available,
        search: source.searchable === 1 ? available : { status: 'unsupported' as const, reason: '片源未开启搜索。' }};
    },
    getCategories: async () => (await adapter()).getCategories!(remote),
    getFilters: async (_: MovieSourceRecord, key: MovieCategoryId) => (await adapter()).getFilters!(remote, key),
    getCatalog: async (_: MovieSourceRecord, query: MovieQuery) => (await adapter()).getCatalog!(remote, query),
    search: async (_: MovieSourceRecord, query: MovieQuery) => (await adapter()).search!(remote, query),
    getDetail: async (_: MovieSourceRecord, item: MovieItem) => (await adapter()).getDetail!(remote, item),
    getPlayback: async (_: MovieSourceRecord, episode: MovieEpisode) => (await adapter()).getPlayback!(remote, episode),
  };
  return withCspJarFallback(port, native);
}

function requirePort(source: MovieSourceRecord, entryId?: string) {
  if (entryId && isCspJarId(entryId)) {
    if (source.csp_route === 'builtin' || source.csp_route === 'gateway') {
      throw new Error('此条目来自 JAR。请从当前片源重新打开影片。');
    }
    const jar = bundledCspPort(source);
    if (!jar) throw new Error(cspJvmUnavailableReason(source) ?? '此条目来自 JAR，请重新启用对应 JVM 插件。');
    return withCspJarFallback(jar, jar, true);
  }
  const port = resolvePort(source);
  if (!port) throw new Error(missingPortReason(source));
  return port;
}

function missingPortReason(source: MovieSourceRecord) {
  if (source.csp_route === 'gateway') return '已指定 Spider 网关，请确认网关已连接并支持该片源。';
  if (source.csp_route === 'builtin') return '此片源暂无匹配的内置规则。';
  return cspJvmUnavailableReason(source) ?? (source.csp_route === 'jvm'
    ? '已指定本机 JVM，请先安装匹配的开发包并信任对应插件。' : getCspPortMissingReason(source.api));
}

export const cspAdapter: MovieSourceAdapter = {
  id: 'csp',

  supports(source) {
    return source.api_kind === 'csp-plugin' && /^csp_/i.test(source.api.trim());
  },

  getCapabilities(source): SourceCapabilities {
    const port = resolvePort(source);
    if (!port) {
      const reason = missingPortReason(source);
      return {
        catalog: { status: 'pending', reason: `${reason}（catalog）` },
        search: { status: 'pending', reason: `${reason}（search）` },
        detail: { status: 'pending', reason: `${reason}（detail）` },
        playback: { status: 'pending', reason: `${reason}（playback）` },
      };
    }
    return port.getCapabilities(source);
  },

  async getCategories(source): Promise<MovieCategory[]> {
    const operation = requirePort(source).getCategories;
    return operation ? operation(source) : [];
  },

  async getFilters(source, categoryId: MovieCategoryId): Promise<MovieFilterDefinition[]> {
    const operation = requirePort(source, categoryId).getFilters;
    return operation ? operation(source, categoryId) : [];
  },

  async getCatalog(source, query: MovieQuery): Promise<MovieListResult> {
    const operation = requirePort(source, query.categoryId).getCatalog;
    if (!operation) throw new Error(getCspPortMissingReason(source.api, 'catalog'));
    return operation(source, query);
  },

  async search(source, query: MovieQuery): Promise<MovieListResult> {
    const operation = requirePort(source).search;
    if (!operation) throw new Error(getCspPortMissingReason(source.api, 'search'));
    return operation(source, query);
  },

  async getDetail(source, item: MovieItem): Promise<MovieDetail> {
    const operation = requirePort(source, item.id).getDetail;
    if (!operation) throw new Error(getCspPortMissingReason(source.api, 'detail'));
    return operation(source, item);
  },

  async getPlayback(source, episode: MovieEpisode): Promise<PlaybackResult> {
    const operation = requirePort(source, episode.id).getPlayback;
    if (!operation) throw new Error(getCspPortMissingReason(source.api, 'playback'));
    return operation(source, episode);
  },
};
