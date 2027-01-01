import type { MovieSourceRecord } from '../../types/subscription';
import { gatewayAvailable, gatewaySettings, gatewayVerificationRevision, invokeGateway } from '../spider-gateway';
import type { CspPortAdapter } from './csp-port-registry';

function page(value: unknown) {
  return Math.max(1, Math.floor(Number(value) || 1));
}

async function loadOperations() {
  const { createCatVodOperations } = await import('./javascript-spider-adapter');
  return createCatVodOperations(async (source, action) => action(async ([method], args) => {
    switch (method) {
      case 'homeContent': return invokeGateway(source, 'home', {});
      case 'homeVideoContent': return invokeGateway(source, 'homeVod', {});
      case 'categoryContent': return invokeGateway(source, 'category', {
        tid: String(args[0]), pg: page(args[1]), filter: args[3] ?? {},
      });
      case 'searchContent': return invokeGateway(source, 'search', { wd: String(args[0]), pg: page(args[2]) });
      case 'detailContent': return invokeGateway(source, 'detail', { id: String(args[0]) });
      case 'playerContent': return invokeGateway(source, 'play', { flag: String(args[0]), id: String(args[1]) });
      default: throw new Error('Spider method not implemented: ' + method);
    }
  }), () => {
    const { baseUrl, enabled } = gatewaySettings();
    return enabled ? new URL(baseUrl + '/') : null;
  });
}

let operations: ReturnType<typeof loadOperations> | undefined;
const adapter = () => operations ??= loadOperations().catch(error => {
  operations = undefined;
  throw error;
});

export function gatewayCspPort(source: MovieSourceRecord): CspPortAdapter | undefined {
  if (!gatewayAvailable(source)) return;
  const settings = gatewaySettings();
  const supported = { status: 'supported' as const, reason: '由网关「' + settings.deviceName + '」处理，实际能力以调用结果为准。' };
  // Use a separate cache namespace per endpoint. No gateway token is included
  // in the source or forwarded as a playback header.
  const record = { ...source, subscription_synced_at: (source.subscription_synced_at ?? '') + '|' + settings.baseUrl + '|' + gatewayVerificationRevision() };
  return {
    getCapabilities: () => ({
      catalog: supported, detail: supported, playback: supported,
      search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '片源未开启搜索。' },
    }),
    getCategories: async () => (await adapter()).getCategories(record),
    getFilters: async (_, id) => (await adapter()).getFilters(record, id),
    getCatalog: async (_, query) => (await adapter()).getCatalog(record, query),
    search: async (_, query) => (await adapter()).search(record, query),
    getDetail: async (_, item) => (await adapter()).getDetail(record, item),
    getPlayback: async (_, episode) => (await adapter()).getPlayback(record, episode),
  };
}
