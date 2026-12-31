import type { MovieSourceRecord } from './subscription';

export type SourceCapability =
  | 'catalog'
  | 'search'
  | 'detail'
  | 'playback';

export type SourceScriptRuntime = 'quickjs' | 'cpython' | 'csp' | 'none';

export type SourceSupportStatus =
  | 'supported'
  | 'pending'
  | 'unsupported';

export type SourceAdapterId =
  | 'tvbox-http'
  | 'media-playlist'
  | 'telegram'
  | 'csp'
  | 'javascript'
  | 'catpaw'
  | 'drpy'
  | 'python'
  | 'java-plugin'
  | 'external-code'
  | 'cjys'
  | 'unknown';

export interface SourceCapabilityState {
  status: SourceSupportStatus;
  reason: string | null;
}

export interface SourceCapabilities {
  catalog: SourceCapabilityState;
  search: SourceCapabilityState;
  detail: SourceCapabilityState;
  playback: SourceCapabilityState;
}

export interface SourceRuntimeInfo {
  sourceId: number;
  sourceName: string;
  adapterId: SourceAdapterId;
  adapterRegistered: boolean;
  capabilities: SourceCapabilities;
}

export interface MovieQuery {
  keyword?: string;
  categoryId?: string;
  categoryKey?: LegacyMovieCategoryKey;
  page?: number;
  pageSize?: number;
  filters?: Record<string, string>;
}


export type MovieCategoryId = string;

/** Legacy callers may still request a semantic category; UI uses categoryId. */
export type LegacyMovieCategoryKey =
  | 'movie'
  | 'series'
  | 'anime'
  | 'east-asia'
  | 'western';

export interface MovieCategory {
  id: MovieCategoryId;
  name: string;
}

export interface MovieFilterOption {
  value: string;
  label: string;
}

export interface MovieFilterDefinition {
  id: string;
  name: string;
  options: MovieFilterOption[];
}
export interface MovieItem {
  id: string;
  sourceId: number;
  sourceKey: string;
  title: string;
  aliases?: string[];
  posterUrl: string | null;
  detailUrl: string | null;
  year: string | null;
  remarks: string | null;
}

export interface MovieListResult {
  items: MovieItem[];
  page: number;
  hasMore: boolean;
}

export interface MovieDetail {
  id: string;
  sourceId: number;
  sourceKey: string;
  title: string;
  aliases?: string[];
  posterUrl: string | null;
  overview: string | null;
  year?: string | null;
  actors?: string[];
  directors?: string[];
  genres?: string[];
  region?: string;
  language?: string;
  remarks?: string | null;
  rating?: number;
  episodes: MovieEpisode[];
  webPlaylist?: MovieEpisode;
  officialWatchUrl?: string;
}

export interface MovieEpisode {
  mediaEntryId?: string;
  id: string;
  name: string;
  url: string;
  lineId?: string;
  lineName?: string;
}

export type PlaybackVariant = { url: string; label: string; headers?: Record<string, string> };

export type PlaybackResult =
  | { url: string; headers?: Record<string, string>; kind?: 'media'; variants?: PlaybackVariant[] }
  | { url: string; kind: 'web-page'; headers?: never };

export interface MovieSourceAdapter {
  readonly id: SourceAdapterId;

  supports(source: MovieSourceRecord): boolean;

  getCapabilities(source: MovieSourceRecord): SourceCapabilities;

  getCategories?(
    source: MovieSourceRecord,
  ): Promise<MovieCategory[]> | MovieCategory[];

  getFilters?(
    source: MovieSourceRecord,
    categoryId: MovieCategoryId,
  ): Promise<MovieFilterDefinition[]> | MovieFilterDefinition[];
  getCatalog?(
    source: MovieSourceRecord,
    query: MovieQuery,
  ): Promise<MovieListResult>;

  search?(
    source: MovieSourceRecord,
    query: MovieQuery,
  ): Promise<MovieListResult>;

  getDetail?(
    source: MovieSourceRecord,
    item: MovieItem,
  ): Promise<MovieDetail>;

  getPlayback?(
    source: MovieSourceRecord,
    episode: MovieEpisode,
  ): Promise<PlaybackResult>;
}
