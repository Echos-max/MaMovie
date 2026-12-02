import type { MovieSourceRecord } from '../types/subscription';
import type {
  MovieDetail,
  MovieEpisode,
  MovieItem,
  MovieListResult,
  MovieQuery,
  MovieCategory,
  MovieCategoryId,
  MovieFilterDefinition,
  PlaybackResult,
  SourceCapability,
} from '../types/source-adapter';
import { getSourceAdapter } from './source-adapters';
import { resolveAdapterId } from './source-capabilities';

export type SourceAdapterErrorCode =
  | 'ADAPTER_NOT_FOUND'
  | 'SOURCE_NOT_SUPPORTED'
  | 'CAPABILITY_UNAVAILABLE'
  | 'OPERATION_NOT_IMPLEMENTED';

export class SourceAdapterError extends Error {
  constructor(
    public readonly code: SourceAdapterErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'SourceAdapterError';
  }
}

function requireAdapter(
  source: MovieSourceRecord,
  capability: SourceCapability,
) {
  const adapterId = resolveAdapterId(source);
  const adapter = getSourceAdapter(adapterId);

  if (!adapter) {
    throw new SourceAdapterError(
      'ADAPTER_NOT_FOUND',
      `片源「${source.name}」对应的 ${adapterId} 适配器尚未注册。`,
    );
  }

  if (!adapter.supports(source)) {
    throw new SourceAdapterError(
      'SOURCE_NOT_SUPPORTED',
      `当前适配器不支持片源「${source.name}」的配置。`,
    );
  }

  const capabilityState = adapter.getCapabilities(source)[capability];

  if (capabilityState.status !== 'supported') {
    throw new SourceAdapterError(
      'CAPABILITY_UNAVAILABLE',
      capabilityState.reason ??
        `片源「${source.name}」暂不支持此功能。`,
    );
  }

  return adapter;
}

export async function getSourceCatalog(
  source: MovieSourceRecord,
  query: MovieQuery = {},
): Promise<MovieListResult> {
  const adapter = requireAdapter(source, 'catalog');

  if (!adapter.getCatalog) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了目录能力，但尚未实现目录查询。',
    );
  }

  return adapter.getCatalog(source, query);
}

export async function searchSourceMovies(
  source: MovieSourceRecord,
  query: MovieQuery,
): Promise<MovieListResult> {
  const adapter = requireAdapter(source, 'search');

  if (!adapter.search) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了搜索能力，但尚未实现搜索。',
    );
  }

  return adapter.search(source, query);
}

export async function getSourceMovieDetail(
  source: MovieSourceRecord,
  item: MovieItem,
): Promise<MovieDetail> {
  const adapter = requireAdapter(source, 'detail');

  if (!adapter.getDetail) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了详情能力，但尚未实现详情查询。',
    );
  }

  return adapter.getDetail(source, item);
}

export async function getSourcePlayback(
  source: MovieSourceRecord,
  episode: MovieEpisode,
): Promise<PlaybackResult> {
  const adapter = requireAdapter(source, 'playback');

  if (!adapter.getPlayback) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了播放能力，但尚未实现播放地址解析。',
    );
  }

  return adapter.getPlayback(source, episode);
}
/**
 * 获取指定影视源支持的语义分类。
 * 分类定义由各自适配器提供，通用层不硬编码源特定分类 ID。
 */
export async function getSourceCategories(
  source: MovieSourceRecord,
): Promise<MovieCategory[]> {
  const adapter = requireAdapter(source, 'catalog');

  if (!adapter.getCategories) {
    return [];
  }

  return adapter.getCategories(source);
}

/**
 * 获取指定影视源在指定语义分类下支持的筛选项。
 */
export async function getSourceFilters(
  source: MovieSourceRecord,
  categoryId: MovieCategoryId,
): Promise<MovieFilterDefinition[]> {
  const adapter = requireAdapter(source, 'catalog');

  if (!adapter.getFilters) {
    return [];
  }

  return adapter.getFilters(source, categoryId);
}