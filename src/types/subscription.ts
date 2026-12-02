export type TvBoxApiKind =
  | 'csp-plugin'
  | 'http-api'
  | 'javascript'
  | 'python'
  | 'java-plugin'
  | 'external-code'
  | 'unknown';

export type SubscriptionStatus = 'ready' | 'error';

export interface ParsedMovieSource {
  siteKey: string;
  name: string;
  api: string;
  siteType: number | null;
  apiKind: TvBoxApiKind;
  searchable: boolean;
  quickSearch: boolean;
  filterable: boolean;
  ext: unknown;
  raw: Record<string, unknown>;
}

export interface ParsedTvBoxConfig {
  name: string | null;
  sites: ParsedMovieSource[];
}

export interface AddSubscriptionInput {
  url: string;
  name?: string;
}

export interface SubscriptionRecord {
  id: number;
  name: string;
  url: string;
  enabled: number;
  status: SubscriptionStatus;
  source_count: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
  last_synced_at: string | null;
  last_error: string | null;
}

export interface MovieSourceRecord {
  id: number;
  subscription_id: number;
  site_key: string;
  name: string;
  api: string;
  site_type: number | null;
  api_kind: TvBoxApiKind;
  searchable: number;
  quick_search: number;
  filterable: number;
  ext_json: string | null;
  raw_json: string;
  sort_order: number;
}