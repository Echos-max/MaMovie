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
  PlaybackResult,
  SourceCapabilities,
  SourceCapability,
} from '../../types/source-adapter';

/**
 * 一个 CSP Java Spider 对应一个独立的 iOS 移植实现。
 * 不执行 Android JAR/DEX；移植实现使用 TypeScript/JavaScript 和 App 内宿主能力。
 */
export interface CspPortAdapter {
  getCapabilities(source: MovieSourceRecord): SourceCapabilities;
  getCategories?(source: MovieSourceRecord): Promise<MovieCategory[]> | MovieCategory[];
  getFilters?(
    source: MovieSourceRecord,
    categoryId: MovieCategoryId,
  ): Promise<MovieFilterDefinition[]> | MovieFilterDefinition[];
  getCatalog?(source: MovieSourceRecord, query: MovieQuery): Promise<MovieListResult>;
  search?(source: MovieSourceRecord, query: MovieQuery): Promise<MovieListResult>;
  getDetail?(source: MovieSourceRecord, item: MovieItem): Promise<MovieDetail>;
  getPlayback?(source: MovieSourceRecord, episode: MovieEpisode): Promise<PlaybackResult>;
}

const ports = new Map<string, CspPortAdapter>();

function normalizeCspApi(api: string): string {
  const normalized = api.trim();
  if (!/^csp_[a-z0-9_]+$/i.test(normalized)) {
    throw new Error(`无效的 CSP 类名：${api}`);
  }
  return normalized.toLowerCase();
}

export function registerCspPort(api: string, port: CspPortAdapter): void {
  ports.set(normalizeCspApi(api), port);
}

export function unregisterCspPort(api: string): boolean {
  return ports.delete(normalizeCspApi(api));
}

export function getCspPort(sourceOrApi: MovieSourceRecord | string): CspPortAdapter | undefined {
  const api = typeof sourceOrApi === 'string' ? sourceOrApi : sourceOrApi.api;
  if (!/^csp_/i.test(api.trim())) return undefined;
  return ports.get(api.trim().toLowerCase());
}

export function getRegisteredCspPorts(): string[] {
  return Array.from(ports.keys()).sort();
}

export function getCspPortMissingReason(api: string, capability?: SourceCapability): string {
  const suffix = capability ? `（${capability}）` : '';
  return `CSP Spider「${api}」当前不可用${suffix}。可使用声明了 TVBox 接口的 ext 配置、独立适配、映匣端口，或使用内置对应 JAR/DEX 的 JVM 开发版，也可在扩展管理中检查可信插件。`;
}
