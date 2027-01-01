import type { MovieSourceRecord } from '../../types/subscription';
import { checkSourceOperation } from '../source-operation';
import { resolveCspArchive } from './csp-archive';
import type { CspPortAdapter } from './csp-port-registry';
import { cspPreparationState, ensurePluginState, isCspPluginPreparable, pluginState } from './csp-jvm-plugins';
export { setCspJvmModuleLoader, type CspJvmModule } from './csp-jvm-plugins';

const operations: Record<string, string> = {
  homeContent: 'home', homeVideoContent: 'recommendations', categoryContent: 'category',
  searchContent: 'search', detailContent: 'detail', playerContent: 'playback',
};

async function loadOperations() {
  const { createCatVodOperations } = await import('./javascript-spider-adapter');
  return createCatVodOperations(async (source, action) => {
    checkSourceOperation(source);
    const state = pluginState(source) ?? await ensurePluginState(source);
    checkSourceOperation(source);
    if (!state) throw new Error('当前片源未启用匹配的 CSP 插件。');
    return action(async ([method], args) => {
      const operation = operations[method];
      if (!operation) throw new Error(`Spider method not implemented: ${method}`);
      let first = '', second = '';
      let flag = false;
      let filters: Record<string, string> = {};
      let values: string[] = [];
      if (operation === 'home') flag = Boolean(args[0]);
      if (operation === 'category') {
        [first, second, flag, filters] = args as [string, string, boolean, Record<string, string>];
      }
      if (operation === 'search') [first, flag, second] = args as [string, boolean, string];
      if (operation === 'detail') values = [String(args[0])];
      if (operation === 'playback') [first, second, values] = args as [string, string, string[]];
      checkSourceOperation(source);
      const result = await state.invoke(operation, first, second, flag, filters, values);
      checkSourceOperation(source);
      try { return JSON.parse(result) as unknown; } catch { return result; }
    });
  }, source => {
    const archive = resolveCspArchive(source);
    return archive ? new URL(archive.archiveUrl) : null;
  });
}

let sharedOperations: ReturnType<typeof loadOperations> | undefined;
const adapter = () => sharedOperations ??= loadOperations().catch(error => {
  sharedOperations = undefined;
  throw error;
});

export function bundledCspPort(source: MovieSourceRecord): Required<CspPortAdapter> | undefined {
  const state = pluginState(source);
  const preparable = isCspPluginPreparable(source);
  if (!state && !preparable) return;
  const preparation = cspPreparationState(source);
  const supported = { status: 'supported' as const,
    reason: state?.origin === 'device' ? '已匹配本机可信插件，尚需按功能实测。'
      : preparation?.phase === 'failed' || preparation?.phase === 'checking' ? preparation.summary
      : preparable ? '可尝试准备插件，未验证目录、搜索、详情及播放。' : null };
  return {
    getCapabilities: () => ({
      catalog: supported, detail: supported, playback: supported,
      search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '片源未开启搜索。' },
    }),
    getCategories: async record => (await adapter()).getCategories(record),
    getFilters: async (record, id) => (await adapter()).getFilters(record, id),
    getCatalog: async (record, query) => (await adapter()).getCatalog(record, query),
    search: async (record, query) => (await adapter()).search(record, query),
    getDetail: async (record, item) => (await adapter()).getDetail(record, item),
    getPlayback: async (record, episode) => (await adapter()).getPlayback(record, episode),
  };
}
