const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const projectRoot = path.resolve(__dirname, '..');
const originalLoad = Module._load;

// This test exercises the real TypeScript registry/capability code in Node.
// Native iOS calls are stubbed because this is an architecture-level test,
// not a substitute for the device build or QuickJS/CPython runtime tests.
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

Module._load = function (request, parent, isMain) {
  if (request.endsWith('/source-script-url') || request === '../source-script-url') {
    return {
      resolveSourceScriptUrl: async () => new URL('https://example.test/script.js'),
      isRemoteScriptPath: (value) => /\.(?:js|mjs|cjs|py)(?:$|[?#])/i.test(value),
    };
  }
  if (request === 'expo-sqlite') {
    return { openDatabaseAsync: async () => ({}) };
  }
  if (request === 'expo' || request === 'expo-modules-core') {
    return {
      requireOptionalNativeModule: () => ({
        createSession: async () => 'test-session',
        evaluate: async () => ({ status: 0, result: 'null' }),
        cancel: async () => true,
        destroySession: async () => true,
        initialize: async () => true,
        createPythonSession: async () => true,
        destroyPythonSession: async () => true,
      }),
    };
  }
  if (request === 'expo-file-system') {
    return { Paths: { bundle: { uri: 'file:///mock/app.bundle' } } };
  }
  if (request === 'marco-cpython') {
    return {
      initializeCPython: async () => true,
      createPythonSession: async () => true,
      evaluatePython: async () => ({ output: '' }),
      destroyPythonSession: async () => true,
    };
  }
  if (request === 'node-html-parser') {
    return { parse: () => ({ querySelector: () => null, querySelectorAll: () => [] }) };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function source(apiKind, api, id = 1, searchable = 1) {
  return {
    id,
    subscription_id: 1,
    site_key: `test-${id}`,
    name: `测试源-${id}`,
    api,
    site_type: 1,
    api_kind: apiKind,
    searchable,
    quick_search: searchable,
    filterable: 1,
    ext_json: null,
    raw_json: '{}',
    sort_order: 0,
  };
}

function assertAllCapabilities(info, expectedStatus) {
  for (const key of ['catalog', 'search', 'detail', 'playback']) {
    assert.equal(info.capabilities[key].status, expectedStatus, `${info.adapterId}.${key}`);
  }
}

async function main() {
  const { getSourceRuntimeInfo, resolveAdapterId } = require(path.join(projectRoot, 'src/services/source-capabilities.ts'));
  const { getRegisteredSourceAdapters, registerSourceAdapter, unregisterSourceAdapter } = require(path.join(projectRoot, 'src/services/source-adapters.ts'));
  const { getSourceCatalog, getSourcePlayback, SourceAdapterError } = require(path.join(projectRoot, 'src/services/source-adapter-runtime.ts'));

  // 1. The application registry includes the supported VOD adapters and the Drpy/CSP dispatchers.
  const registered = getRegisteredSourceAdapters();
  for (const expected of ['cjys', 'tvbox-http', 'javascript', 'python', 'drpy', 'csp']) {
    assert.ok(registered.includes(expected), `adapter ${expected} must be registered`);
  }

  // 2. A standard HTTP API configuration reports executable capabilities.
  const http = getSourceRuntimeInfo(source('http-api', 'https://example.test/api.php/provide/vod'));
  assert.equal(http.adapterId, 'tvbox-http');
  assert.equal(http.adapterRegistered, true);
  assertAllCapabilities(http, 'supported');

  // 3. A remote classic JavaScript Spider is routed to QuickJS.
  const js = getSourceRuntimeInfo(source('javascript', 'https://example.test/spider.js', 2));
  assert.equal(js.adapterId, 'javascript');
  assert.equal(js.adapterRegistered, true);
  assertAllCapabilities(js, 'supported');

  // 4. A Drpy marker must route to its own adapter, never the classic JS Spider adapter.
  const drpySource = source('drpy', 'https://example.test/drpy2.min.js', 3);
  drpySource.site_key = 'drpy_js_测试规则';
  const drpy = getSourceRuntimeInfo(drpySource);
  assert.equal(drpy.adapterId, 'drpy');
  assert.equal(drpy.adapterRegistered, true);
  assert.equal(drpy.capabilities.catalog.status, 'pending');
  assert.match(drpy.capabilities.catalog.reason, /ext/);

  // 5. A remote Python script is routed to CPython.
  const py = getSourceRuntimeInfo(source('python', 'https://example.test/spider.py', 4));
  assert.equal(py.adapterId, 'python');
  assert.equal(py.adapterRegistered, true);
  assertAllCapabilities(py, 'supported');

  // 6. Search must reflect the source's searchable flag.
  const noSearch = getSourceRuntimeInfo(source('http-api', 'https://example.test/api.php', 5, 0));
  assert.equal(noSearch.capabilities.catalog.status, 'supported');
  assert.equal(noSearch.capabilities.search.status, 'unsupported');

  // 7. CSP has a registered migration dispatcher but remains pending until a specific iOS port is added.
  const csp = getSourceRuntimeInfo(source('csp-plugin', 'csp_Test', 6));
  assert.equal(csp.adapterId, 'csp');
  assert.equal(csp.adapterRegistered, true);
  assertAllCapabilities(csp, 'pending');
  const jar = getSourceRuntimeInfo(source('java-plugin', 'https://example.test/plugin.jar', 7));
  assertAllCapabilities(jar, 'unsupported');

  // 8. The historical CJYS script path continues to route to its dedicated adapter.
  const cjys = source('python', './py/初见影视.py', 8);
  assert.equal(resolveAdapterId(cjys), 'cjys');
  assertAllCapabilities(getSourceRuntimeInfo(cjys), 'supported');

  // 9. Runtime gates now use the same reconciled capability state as diagnostics.
  registerSourceAdapter({
    id: 'external-code',
    supports: () => true,
    getCapabilities: () => ({
      catalog: { status: 'supported', reason: null },
      search: { status: 'unsupported', reason: 'not enabled' },
      detail: { status: 'unsupported', reason: 'not enabled' },
      playback: { status: 'unsupported', reason: 'not enabled' },
    }),
  });
  const incomplete = source('external-code', 'old-code-reference', 9);
  assert.equal(getSourceRuntimeInfo(incomplete).capabilities.catalog.status, 'unsupported');
  await assert.rejects(
    () => getSourceCatalog(incomplete, {}),
    (error) => error instanceof SourceAdapterError && error.code === 'CAPABILITY_UNAVAILABLE',
  );
  unregisterSourceAdapter('external-code');
  const state = { status:'supported', reason:null };
  registerSourceAdapter({id:'external-code', supports:()=>true,
    getCapabilities:()=>({catalog:state,search:state,detail:state,playback:state}),
    getPlayback:async()=>({kind:'web-page',url:'https://example.test/watch'})});
  assert.equal((await getSourcePlayback(incomplete,{name:'fixture'}, {allowWebPage:true})).kind,'web-page');
  await assert.rejects(()=>getSourcePlayback(incomplete,{name:'fixture'}), /网页/);
  unregisterSourceAdapter('external-code');

  console.log('阶段 1 架构测试通过：9/9');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
