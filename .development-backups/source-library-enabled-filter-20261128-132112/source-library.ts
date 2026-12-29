import type { MovieSourceRecord } from '../types/subscription';
import type {
  SourceCapabilities,
  SourceCapability,
  SourceRuntimeInfo,
  SourceSupportStatus,
} from '../types/source-adapter';
import { listMovieSources } from './subscriptions';
import { getSourceRuntimeInfo } from './source-capabilities';

export interface MovieSourceRuntimeEntry {
  source: MovieSourceRecord;
  runtime: SourceRuntimeInfo;
  capabilities: SourceCapabilities;
}

export async function listMovieSourceRuntimeInfo(
  subscriptionId?: number,
): Promise<MovieSourceRuntimeEntry[]> {
  const sources = await listMovieSources(subscriptionId);

  return sources.map((source) => {
    const runtime = getSourceRuntimeInfo(source);

    return {
      source,
      runtime,
      capabilities: runtime.capabilities,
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