import type { MovieSourceRecord } from '../types/subscription';
import type {
  SourceCapabilities,
  SourceCapability,
  SourceRuntimeInfo,
  SourceSupportStatus,
} from '../types/source-adapter';
import { listMovieSources, listSubscriptions } from './subscriptions';
import { getSourceRuntimeInfo } from './source-capabilities';
import { activePacks, listAdapterPacks } from './adapter-packs';
import { gatewayRevision, loadGatewaySettings } from './spider-gateway';

export interface MovieSourceRuntimeEntry {
  source: MovieSourceRecord;
  runtime: SourceRuntimeInfo;
  capabilities: SourceCapabilities;
  subscriptionEnabled: boolean;
  subscriptionName?: string;
}

/** Compare runtime revisions without retaining tokens or whole scripts in screen keys. */
export function sourceLibraryVersion(entries: MovieSourceRuntimeEntry[]) {
  return JSON.stringify([
    gatewayRevision(),
    activePacks().filter(pack => pack.enabled).map(pack => [pack.id, pack.updatedAt]),
    entries.map(({ source, runtime, capabilities, subscriptionName }) => [
      source.subscription_id, source.id, source.name, source.site_key, source.subscription_synced_at,
      source.pinned, source.custom_group, subscriptionName, source.enabled,
      source.searchable, source.search_enabled, source.quick_search, source.filterable, source.csp_route,
      source.script_override_revision, runtime.adapterId, capabilities.catalog.status, capabilities.search.status,
      capabilities.detail.status, capabilities.playback.status,
    ]),
  ]);
}

export interface SourceLibraryOptions {
  /** 诊断页面可设为 true，以便查看已停用订阅中的片源。 */
  includeDisabledSubscriptions?: boolean;
  includeDisabledSources?: boolean;
}

export async function listMovieSourceRuntimeInfo(
  subscriptionId?: number,
  options: SourceLibraryOptions = {},
): Promise<MovieSourceRuntimeEntry[]> {
  const [sources, subscriptions] = await Promise.all([
    listMovieSources(subscriptionId),
    listSubscriptions(),
    listAdapterPacks(),
    loadGatewaySettings(),
  ]);

  const subscriptionById = new Map<number, (typeof subscriptions)[number]>();
  for (const subscription of subscriptions) {
    subscriptionById.set(subscription.id, subscription);
  }

  return sources
    .filter((source) => {
      const subscription = subscriptionById.get(source.subscription_id);
      if (!subscription) return false;
      return (options.includeDisabledSubscriptions || subscription.enabled === 1) &&
        (options.includeDisabledSources || source.enabled !== 0);
    })
    .map((source) => {
      const runtime = getSourceRuntimeInfo(source);
      const subscription = subscriptionById.get(source.subscription_id);
      return {
        source,
        runtime,
        capabilities: runtime.capabilities,
        subscriptionEnabled: subscription?.enabled === 1,
        subscriptionName: subscription?.name,
      };
    });
}

export function groupSourceEntries(entries: MovieSourceRuntimeEntry[]) {
  const groups = new Map<string, { key: string; title: string; entries: MovieSourceRuntimeEntry[] }>();
  for (const entry of entries) {
    const { source } = entry;
    const title = source.pinned ? '已置顶' : source.custom_group || entry.subscriptionName || '影视源';
    const key = source.pinned ? 'pinned' : source.custom_group ? 'group:' + title : 'subscription:' + source.subscription_id;
    const group = groups.get(key) ?? { key, title, entries: [] };
    group.entries.push(entry);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export async function listMovieSourcesWithCapability(
  capability: SourceCapability,
  status: SourceSupportStatus = 'supported',
  subscriptionId?: number,
): Promise<MovieSourceRuntimeEntry[]> {
  const entries = await listMovieSourceRuntimeInfo(subscriptionId);
  return entries.filter(
    (entry) => entry.capabilities[capability].status === status,
  );
}
