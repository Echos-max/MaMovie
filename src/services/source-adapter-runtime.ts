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
import { checkSourceOperation, sourceOperation, withSourceOperation } from './source-operation';
import { getSourceRuntimeInfo } from './source-capabilities';
import { effectiveScriptSource } from './script-extension-config';
import { sourceParseServices } from './source-adapters/parse-services';
import { resolveVodPage, vodWebProbeAvailable, VodWebInteractionRequired } from './source-adapters/vod-playback-resolver';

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
  checkSourceOperation(source);
  const config = withSourceOperation(effectiveScriptSource(source), sourceOperation(source));
  const runtime = getSourceRuntimeInfo(source, config);
  const adapter = getSourceAdapter(runtime.adapterId);

  if (!adapter) {
    throw new SourceAdapterError(
      'ADAPTER_NOT_FOUND',
      runtime.capabilities[capability].reason ??
        `片源「${source.name}」对应的 ${runtime.adapterId} 适配器尚未注册。`,
    );
  }

  if (runtime.capabilities[capability].status !== 'supported') {
    const state = runtime.capabilities[capability];
    throw new SourceAdapterError(
      'CAPABILITY_UNAVAILABLE',
      state.reason ?? `片源「${source.name}」暂不支持此功能。`,
    );
  }

  return { adapter, config };
}

export async function getSourceCatalog(
  source: MovieSourceRecord,
  query: MovieQuery = {},
): Promise<MovieListResult> {
  const { adapter, config } = requireAdapter(source, 'catalog');
  if (!adapter.getCatalog) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了目录能力，但尚未实现目录查询。',
    );
  }
  return adapter.getCatalog(config, query);
}

export async function searchSourceMovies(
  source: MovieSourceRecord,
  query: MovieQuery,
): Promise<MovieListResult> {
  const { adapter, config } = requireAdapter(source, 'search');
  if (!adapter.search) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了搜索能力，但尚未实现搜索。',
    );
  }
  return adapter.search(config, query);
}

export async function getSourceMovieDetail(
  source: MovieSourceRecord,
  item: MovieItem,
): Promise<MovieDetail> {
  const { adapter, config } = requireAdapter(source, 'detail');
  if (!adapter.getDetail) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了详情能力，但尚未实现详情查询。',
    );
  }
  return adapter.getDetail(config, item);
}

export async function getSourcePlayback(
  source: MovieSourceRecord,
  episode: MovieEpisode,
  options: { allowWebPage?: boolean } = {},
): Promise<PlaybackResult> {
  const { adapter, config } = requireAdapter(source, 'playback');
  if (!adapter.getPlayback) {
    throw new SourceAdapterError(
      'OPERATION_NOT_IMPLEMENTED',
      '适配器声明了播放能力，但尚未实现播放地址解析。',
    );
  }
  const playback = await adapter.getPlayback(config, episode);
  checkSourceOperation(config);
  if (playback.kind === 'web-page') {
    const media = vodWebProbeAvailable() || sourceParseServices(config).length
      ? await resolveVodPage(config, episode, playback.url).catch(error => {
        if (options.allowWebPage && typeof VodWebInteractionRequired === 'function' && error instanceof VodWebInteractionRequired) return undefined;
        throw error;
      }) : undefined;
    checkSourceOperation(config);
    if (media) return media;
    if (options.allowWebPage) return playback;
    throw new Error('该线路只提供网页，无法在应用内播放。');
  }
  return playback;
}

/** 获取指定影视源支持的语义分类。 */
export async function getSourceCategories(
  source: MovieSourceRecord,
): Promise<MovieCategory[]> {
  const { adapter, config } = requireAdapter(source, 'catalog');
  if (!adapter.getCategories) return [];
  return adapter.getCategories(config);
}

/** 获取指定影视源在指定语义分类下支持的筛选项。 */
export async function getSourceFilters(
  source: MovieSourceRecord,
  categoryId: MovieCategoryId,
): Promise<MovieFilterDefinition[]> {
  const { adapter, config } = requireAdapter(source, 'catalog');
  if (!adapter.getFilters) return [];
  return adapter.getFilters(config, categoryId);
}
