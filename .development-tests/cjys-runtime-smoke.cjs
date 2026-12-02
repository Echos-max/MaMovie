const assert = require('node:assert/strict');

const registry = require('./cjys-runtime-smoke/services/source-adapters.js');
const capabilities = require('./cjys-runtime-smoke/services/source-capabilities.js');
const runtime = require('./cjys-runtime-smoke/services/source-adapter-runtime.js');

const source = {
  id: 999,
  subscription_id: 1,
  site_key: 'cjys-test',
  name: '任意片源名称',
  api: './py/初见影视.py',
  site_type: null,
  api_kind: 'external-code',
  searchable: 1,
  quick_search: 1,
  filterable: 1,
  ext_json: null,
  raw_json: '{}',
  sort_order: 0,
};

const unrelatedSource = {
  ...source,
  id: 1000,
  site_key: 'other-test',
  api: './py/other.py',
};

const registered = registry.getRegisteredSourceAdapters();
assert.ok(registered.includes('cjys'), 'CJYS adapter should be registered');

const adapter = registry.getSourceAdapter('cjys');
assert.ok(adapter, 'CJYS adapter should be retrievable');

assert.equal(
  capabilities.resolveAdapterId(source),
  'cjys',
  'CJYS source should resolve by exact script path',
);

assert.equal(
  adapter.supports(source),
  true,
  'CJYS adapter should support its matching source',
);

assert.equal(
  capabilities.resolveAdapterId(unrelatedSource),
  'external-code',
  'Unrelated external scripts must not resolve to CJYS',
);

assert.equal(
  adapter.supports(unrelatedSource),
  false,
  'CJYS adapter must reject unrelated external scripts',
);

const declared = adapter.getCapabilities(source);
for (const name of ['catalog', 'search', 'detail', 'playback']) {
  assert.equal(
    declared[name].status,
    'supported',
    `${name} capability should be declared supported`,
  );
}

for (const name of ['getCatalog', 'search', 'getDetail', 'getPlayback']) {
  assert.equal(
    typeof adapter[name],
    'function',
    `${name} should be implemented`,
  );
}

const runtimeInfo = capabilities.getSourceRuntimeInfo(source);

console.log('注册适配器：', registered);
console.log('运行时信息：', JSON.stringify(runtimeInfo, null, 2));
console.log('通过：初见影视适配器注册与识别');
console.log('通过：其他外部脚本不会误识别为初见影视');
console.log('通过：目录、搜索、详情、播放能力声明');
console.log('通过：四个适配器方法均已实现');
console.log('CJYS_RUNTIME_SMOKE_PASS');