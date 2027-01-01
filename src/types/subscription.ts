export type TvBoxApiKind =
  | 'csp-plugin'
  | 'http-api'
  | 'media-playlist'
  | 'telegram'
  | 'javascript'
  | 'catpaw'
  | 'drpy'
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
  packagedScript?: { runtime: 'javascript' | 'python' | 'drpy'; name: string; path: string; text: string; engine?: string; enginePath?: string; ext?: unknown };
  packagedArchive?: string;
  packagedExt?: Record<string, string>;
  packagedExtFiles?: Record<string, string>;
}

export interface ParsedTvBoxConfig {
  name: string | null;
  sites: ParsedMovieSource[];
  /** Raw Yingxia subscription port map: CSP class name without `csp_` -> script URL. */
  yingxiaPorts: Record<string, string>;
  /** Final URL of the subscription response, used to resolve relative port URLs. */
  configOriginUrl: string | null;
  parseServices?: TvBoxParseService[];
  playbackAdHosts?: string[];
  playbackRules?: TvBoxPlaybackRule[];
  packageArchives?: Map<string, Uint8Array>;
  packageScriptFiles?: Record<string, string>;
}

export interface TvBoxPlaybackRule {
  hosts: string[];
  include: string[];
  exclude: string[];
  playControls: string[];
}

export interface TvBoxParseService {
  name: string;
  type: number;
  url: string;
  flags: string[];
  headers: Record<string, string>;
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
  yingxia_ports_json?: string | null;
  config_origin_url?: string | null;
  parse_services_json?: string | null;
}

export interface MovieSourceRecord {
  id: number;
  subscription_id: number;
  site_key: string;
  name: string;
  api: string;
  site_type: number | null;
  api_kind: TvBoxApiKind;
  enabled?: number;
  pinned?: number;
  search_enabled?: number;
  custom_group?: string | null;
  searchable: number;
  quick_search: number;
  filterable: number;
  ext_json: string | null;
  raw_json: string;
  sort_order: number;
  subscription_yingxia_ports_json?: string | null;
  subscription_synced_at?: string | null;
  subscription_config_origin_url?: string | null;
  subscription_parse_services_json?: string | null;
  script_override_json?: string | null;
  script_override_revision?: number;
  local_script_text?: string;
  local_engine_text?: string;
  local_engine_path?: string;
  local_script_path?: string;
  local_script_bundle_id?: number;
  local_script_files?: Record<string, string>;
  adapter_pack_name?: string;
  csp_route?: 'gateway' | 'jvm' | 'builtin';
  catalog_mode?: 'detail';
  allowed_category_ids?: string[];
}
