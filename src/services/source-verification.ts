import { getDatabase } from './database';
import type { SourceCheckResult } from './source-check';
import type { MovieSourceRuntimeEntry } from './source-library';
import { activePacks } from './adapter-packs';
import { effectiveScriptSource } from './script-extension-config';
import { gatewayVerificationRevision } from './spider-gateway';
import { pluginState } from './source-adapters/csp-jvm-plugins';

export type SourceVerification = SourceCheckResult & { checkedAt?: string };

export function sourceVerificationRevision({ source, runtime, capabilities, subscriptionEnabled }: MovieSourceRuntimeEntry) {
  let pack: string | undefined;
  let route = source.csp_route;
  let plugin: string | undefined;
  try {
    const effective = effectiveScriptSource(source);
    pack = effective.adapter_pack_name;
    route = effective.csp_route;
    if (effective.api_kind === 'csp-plugin' && route !== 'builtin' && route !== 'gateway') {
      plugin = pluginState(effective)?.fingerprint;
    }
  } catch { /* Native module may be unavailable; the next check will re-evaluate. */ }
  return JSON.stringify([
    2, source.subscription_synced_at, source.script_override_revision, source.enabled, subscriptionEnabled,
    source.searchable, source.search_enabled, source.quick_search, source.filterable, route, pack, plugin,
    gatewayVerificationRevision(), activePacks().filter(p => p.enabled).map(p => [p.id,p.updatedAt]),
    runtime.adapterId, capabilities.catalog.status, capabilities.search.status,
    capabilities.detail.status, capabilities.playback.status,
  ]);
}

export async function readSourceVerifications(entries: MovieSourceRuntimeEntry[]): Promise<Record<number, SourceVerification>> {
  if (!entries.length) return {};
  const db = await getDatabase();
  const rows = await db.getAllAsync<{ source_id: number; revision: string; checked_at: string; result: string }>(
    'SELECT source_id, revision, checked_at, result FROM source_verification',
  );
  const revisions = new Map(entries.map(entry => [entry.source.id, sourceVerificationRevision(entry)]));
  const result: Record<number, SourceVerification> = {};
  for (const row of rows) {
    if (revisions.get(row.source_id) !== row.revision) continue;
    try {
      const value = JSON.parse(row.result) as SourceCheckResult;
      if (['media', 'web', 'incomplete'].includes(value.status)) {
        result[row.source_id] = { ...value, checkedAt: row.checked_at };
      }
    } catch { /* Redo checks from unreadable cache entries. */ }
  }
  return result;
}

export async function saveSourceVerification(entry: MovieSourceRuntimeEntry, check: SourceCheckResult, checkedAt: string) {
  if (check.status === 'skipped' || check.status === 'checking') return;
  // Do not persist the sample, which may contain signed source URLs.
  const { status, stage, summary, details } = check;
  const db = await getDatabase();
  await db.runAsync(`INSERT INTO source_verification (source_id, revision, checked_at, result)
    VALUES (?, ?, ?, ?) ON CONFLICT(source_id) DO UPDATE SET
    revision = excluded.revision, checked_at = excluded.checked_at, result = excluded.result
    WHERE source_verification.checked_at <= excluded.checked_at`,
  entry.source.id, sourceVerificationRevision(entry), checkedAt, JSON.stringify({ status, stage, summary, details }));
}
