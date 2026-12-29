const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._load = function (request, parent, isMain) {
  if (request === './source-adapters' && parent?.filename === path.join(root, 'src', 'services', 'source-capabilities.ts')) {
    return { getSourceAdapter: () => undefined };
  }
  return originalLoad.call(this, request, parent, isMain);
};

function source(apiKind, api, key = 'test-source') {
  return {
    id: 1, subscription_id: 1, site_key: key, name: key,
    api, site_type: 3, api_kind: apiKind, searchable: 1,
    quick_search: 1, filterable: 1, ext_json: null, raw_json: '{}', sort_order: 0,
  };
}

async function main() {
  const parser = require(path.join(root, 'src/services/subscription-parser.ts'));
  const { getSourceRuntimeInfo } = require(path.join(root, 'src/services/source-capabilities.ts'));

  const drpyByKey = parser.parseTvBoxConfig({ sites: [{
    key: 'drpy_js_rule', name: 'Drpy Rule', type: 3,
    api: './lib/drpy2.min.js', ext: './js/rule.js',
  }] });
  assert.equal(drpyByKey.sites[0].apiKind, 'drpy');

  const drpyByApi = parser.parseTvBoxConfig({ sites: [{
    key: 'drpy-rule', name: 'Drpy Rule', type: 3,
    api: 'https://cdn.example.test/lib/drpy2.min.js', ext: 'https://cdn.example.test/rule.js',
  }] });
  assert.equal(drpyByApi.sites[0].apiKind, 'drpy');

  const drpy = getSourceRuntimeInfo(source('drpy', './lib/drpy2.min.js', 'drpy_js_rule'));
  assert.equal(drpy.adapterId, 'drpy');
  assert.equal(drpy.adapterRegistered, false);
  assert.equal(drpy.capabilities.catalog.status, 'pending');
  assert.match(drpy.capabilities.catalog.reason, /远程 ext/);

  const csp = getSourceRuntimeInfo(source('csp-plugin', 'csp_Example'));
  assert.equal(csp.adapterId, 'csp');
  assert.equal(csp.adapterRegistered, false);
  assert.equal(csp.capabilities.catalog.status, 'pending');
  assert.match(csp.capabilities.catalog.reason, /逐个移植/);

  const jar = getSourceRuntimeInfo(source('java-plugin', './plugin.jar'));
  assert.equal(jar.adapterId, 'java-plugin');
  assert.equal(jar.adapterRegistered, false);
  assert.equal(jar.capabilities.playback.status, 'unsupported');
  assert.match(jar.capabilities.playback.reason, /DEX/);

  console.log('阶段 5 特殊 Spider 状态测试通过：8 项断言（Drpy 独立识别、CSP/JAR 能力边界）');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
