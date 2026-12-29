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
}

/** Compare runtime revisions without retaining tokens or whole scripts in screen keys. */
export function sourceLibraryVersion(entries: MovieSourceRuntimeEntry[]) {
  return JSON.stringify([
    gatewayRevision(),
    activePacks().filter(pack => pack.enabled).map(pack => [pack.id, pack.updatedAt]),
    entries.map(({source, runtime, capabilities}) => [
      source.subscription_id, source.id, source.name, source.site_key, source.subscription_synced_at,
      source.script_override_revision, runtime.adapterId, capabilities.catalog.status, capabilities.playback.status,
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
      };
    });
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
