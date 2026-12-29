const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
let ts;
try { ts = require('typescript'); }
catch { ts = require('typescript'); }
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      esModuleInterop: true,
    },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

function source(api = 'csp_TestMovie') {
  return {
    id: 91,
    subscription_id: 8,
    site_key: 'csp_test',
    name: 'CSP 测试源',
    api,
    site_type: 3,
    api_kind: 'csp-plugin',
    searchable: 1,
    quick_search: 1,
    filterable: 1,
    ext_json: null,
    raw_json: '{}',
    sort_order: 0,
  };
}

async function main() {
  const parser = require(path.join(root, 'src/services/subscription-parser.ts'));
  const parsedConfig = parser.parseTvBoxConfig({ sites: [{
    key: 'Douban', name: '豆瓣测试源', type: 3, api: 'csp_NewDouBanGuard', searchable: 0,
  }] });
  assert.equal(parsedConfig.sites[0].apiKind, 'csp-plugin');
  assert.equal(parsedConfig.sites[0].api, 'csp_NewDouBanGuard');

  const registry = require(path.join(root, 'src/services/source-adapters/csp-port-registry.ts'));
  const { cspAdapter } = require(path.join(root, 'src/services/source-adapters/csp-adapter.ts'));
  const record = source();

  assert.equal(cspAdapter.supports(record), true);
  assert.equal(cspAdapter.supports(source('https://example.test/api')), false);
  assert.equal(registry.getCspPort(record), undefined);
  assert.deepEqual(registry.getRegisteredCspPorts(), []);

  const pending = cspAdapter.getCapabilities(record);
  for (const capability of ['catalog', 'search', 'detail', 'playback']) {
    assert.equal(pending[capability].status, 'pending');
    assert.match(pending[capability].reason, /csp_TestMovie/);
  }

  const calls = [];
  const port = {
    getCapabilities: () => ({
      catalog: { status: 'supported', reason: null },
      search: { status: 'supported', reason: null },
      detail: { status: 'supported', reason: null },
      playback: { status: 'supported', reason: null },
    }),
    getCategories: async () => [{ id: '1', name: '电影' }],
    getFilters: async (_source, categoryId) => [{ id: 'area', name: `地区-${categoryId}`, options: [] }],
    getCatalog: async (_source, query) => { calls.push(['catalog', query.page]); return { items: [], page: query.page || 1, hasMore: false }; },
    search: async (_source, query) => { calls.push(['search', query.keyword]); return { items: [], page: 1, hasMore: false }; },
    getDetail: async (_source, item) => { calls.push(['detail', item.id]); return { id: item.id, sourceId: 91, sourceKey: 'csp_test', title: item.title, posterUrl: null, overview: null, episodes: [] }; },
    getPlayback: async (_source, episode) => { calls.push(['playback', episode.id]); return { url: episode.url }; },
  };

  registry.registerCspPort('csp_TestMovie', port);
  assert.equal(registry.getCspPort(source('CSP_testmovie')), port, 'class lookup should be case-insensitive');
  assert.deepEqual(registry.getRegisteredCspPorts(), ['csp_testmovie']);
  assert.equal(cspAdapter.getCapabilities(record).catalog.status, 'supported');
  assert.deepEqual(await cspAdapter.getCategories(record), [{ id: '1', name: '电影' }]);
  assert.deepEqual(await cspAdapter.getFilters(record, 'movie'), [{ id: 'area', name: '地区-movie', options: [] }]);
  await cspAdapter.getCatalog(record, { page: 3 });
  await cspAdapter.search(record, { keyword: '测试' });
  await cspAdapter.getDetail(record, { id: 'm1', sourceId: 91, sourceKey: 'csp_test', title: '影片', posterUrl: null, detailUrl: null, year: null, remarks: null });
  await cspAdapter.getPlayback(record, { id: 'e1', name: '第1集', url: 'https://video.example.test/a.m3u8' });
  assert.deepEqual(calls, [['catalog', 3], ['search', '测试'], ['detail', 'm1'], ['playback', 'e1']]);

  assert.equal(registry.unregisterCspPort('CSP_TESTMOVIE'), true);
  assert.equal(registry.getCspPort(record), undefined);
  assert.equal(cspAdapter.getCapabilities(record).catalog.status, 'pending');
  assert.equal(registry.unregisterCspPort('csp_NotRegistered'), false);

  assert.throws(() => registry.registerCspPort('not-a-csp-class', port), /无效的 CSP 类名/);

  // Verify that the central source registry reports CSP ports as pending, not unsupported.
  const originalLoad = Module._load;
  const stubAdapter = (id) => ({
    id, supports: () => false,
    getCapabilities: () => ({
      catalog: { status: 'unsupported', reason: null },
      search: { status: 'unsupported', reason: null },
      detail: { status: 'unsupported', reason: null },
      playback: { status: 'unsupported', reason: null },
    }),
  });
  Module._load = function (request, parent, isMain) {
    if (request === './source-adapters/cjys-adapter') return { cjysAdapter: stubAdapter('cjys') };
    if (request === './source-adapters/tvbox-http-adapter') return { tvboxHttpAdapter: stubAdapter('tvbox-http') };
    if (request === './source-adapters/javascript-spider-adapter') return { javascriptSpiderAdapter: stubAdapter('javascript') };
    if (request === './source-adapters/python-spider-adapter') return { pythonSpiderAdapter: stubAdapter('python') };
    if (request === '../script-runtimes/quickjs-runtime') return { createQuickJSRuntimeSession: async () => { throw new Error('should not execute in capability test'); } };
    if (request === '../source-script-url') return { resolveSourceScriptUrl: async () => new URL('https://example.test/rule.js') };
    return originalLoad.call(this, request, parent, isMain);
  };
  try {
    require(path.join(root, 'src/services/source-adapters.ts'));
    const { getSourceRuntimeInfo } = require(path.join(root, 'src/services/source-capabilities.ts'));
    const cspRuntime = getSourceRuntimeInfo(record);
    assert.equal(cspRuntime.adapterId, 'csp');
    assert.equal(cspRuntime.adapterRegistered, true);
    assert.equal(cspRuntime.capabilities.catalog.status, 'pending');
    assert.match(cspRuntime.capabilities.catalog.reason, /内置对应 JAR\/DEX/);

    const drpyRuntime = getSourceRuntimeInfo({
      ...record, api: './lib/drpy2.min.js', api_kind: 'drpy', ext_json: null,
    });
    assert.equal(drpyRuntime.adapterId, 'drpy');
    assert.equal(drpyRuntime.adapterRegistered, true);
    assert.equal(drpyRuntime.capabilities.catalog.status, 'pending');
    assert.match(drpyRuntime.capabilities.catalog.reason, /远程 ext/);
  } finally {
    Module._load = originalLoad;
  }

  console.log('CSP iOS 移植注册表测试通过：30 项断言（待移植状态、按类名注册、能力委派、大小写兼容、中心诊断状态）');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
