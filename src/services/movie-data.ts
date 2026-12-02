import type {
  MovieItem,
  MovieListResult,
  MovieQuery,
  MovieCategory,
  MovieCategoryId,
  MovieFilterDefinition,
} from '../types/source-adapter';
import type { MovieSourceRecord } from '../types/subscription';
import {
  getSourceCatalog,
  getSourceCategories,
  getSourceFilters,
  searchSourceMovies,
} from './source-adapter-runtime';
import {
  listMovieSourceRuntimeInfo,
  listMovieSourcesWithCapability,
} from './source-library';

export interface MovieSourceSection {
  source: MovieSourceRecord;
  items: MovieItem[];
  page: number;
  hasMore: boolean;
  error: string | null;
}

type SourceLoader = (
  source: MovieSourceRecord,
  query: MovieQuery,
) => Promise<MovieListResult>;

function uniqueSourceItems(items: MovieItem[]): MovieItem[] {
  const seen = new Set<string>();

  return items.filter((item) => {
    const key = `${item.sourceId}:${item.id}`;

    if (seen.has(key)) return false;

    seen.add(key);
    return true;
  });
}

async function loadSourceSection(
  source: MovieSourceRecord,
  query: MovieQuery,
  loader: SourceLoader,
): Promise<MovieSourceSection> {
  try {
    const result = await loader(source, query);

    return {
      source,
      items: uniqueSourceItems(result.items),
      page: result.page,
      hasMore: result.hasMore,
      error: null,
    };
  } catch (error) {
    return {
      source,
      items: [],
      page: query.page ?? 1,
      hasMore: false,
      error:
        error instanceof Error
          ? error.message
          : '影视源请求失败。',
    };
  }
}

async function loadSections(
  capability: 'catalog' | 'search',
  query: MovieQuery,
  loader: SourceLoader,
): Promise<MovieSourceSection[]> {
  const entries = await listMovieSourcesWithCapability(
    capability,
    'supported',
  );

  return Promise.all(
    entries.map((entry) =>
      loadSourceSection(entry.source, query, loader),
    ),
  );
}

/**
 * 按影视源分别加载目录。
 * 每个影视源独立返回数据和分页状态，不按订阅分组。
 */
export function loadMovieCatalogBySource(
  query: MovieQuery = {},
): Promise<MovieSourceSection[]> {
  return loadSections('catalog', query, getSourceCatalog);
}

/**
 * 加载指定影视源的目录，支持独立分页。
 */
export function loadMovieCatalogForSource(
  source: MovieSourceRecord,
  query: MovieQuery = {},
): Promise<MovieSourceSection> {
  return loadSourceSection(source, query, getSourceCatalog);
}

/**
 * 并行搜索所有已启用且支持搜索的影视源。
 * 单个影视源失败不会影响其他影视源的搜索结果。
 */
export function searchMoviesAcrossSources(
  query: MovieQuery,
): Promise<MovieSourceSection[]> {
  return loadSections('search', query, searchSourceMovies);
}

/**
 * 搜索指定影视源，支持独立分页。
 */
export function searchMoviesInSource(
  source: MovieSourceRecord,
  query: MovieQuery,
): Promise<MovieSourceSection> {
  return loadSourceSection(source, query, searchSourceMovies);
}
/**
 * 获取当前启用订阅中的全部影视源及其运行状态。
 * 包含已支持、待接入和不支持目录能力的影视源，供源选择器展示。
 */
export function listCategorySources() {
  return listMovieSourceRuntimeInfo();
}

/**
 * 获取指定影视源提供的语义分类。
 */
export function loadMovieCategoriesForSource(
  source: MovieSourceRecord,
): Promise<MovieCategory[]> {
  return getSourceCategories(source);
}

/**
 * 获取指定影视源在指定语义分类下提供的筛选项。
 */
export function loadMovieFiltersForSource(
  source: MovieSourceRecord,
  categoryId: MovieCategoryId,
): Promise<MovieFilterDefinition[]> {
  return getSourceFilters(source, categoryId);
}