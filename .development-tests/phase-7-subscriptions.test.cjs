const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
let database;
let configResult;
const statements = [];
require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};
Module._load = function (request, parent, isMain) {
  if (request === './database') return { getDatabase: async () => database };
  if (request === './subscription-url') return { normalizeSubscriptionUrl: (value) => value.trim() };
  if (request === './subscription-parser') return { fetchAndParseTvBoxConfig: async () => {
    if (configResult instanceof Error) throw configResult;
    return configResult;
  } };
  return originalLoad.call(this, request, parent, isMain);
};

function makeDatabase() {
  const saved = {
    id: 1, name: '测试订阅', url: 'https://config.example.test/tv', enabled: 1,
    status: 'ready', source_count: 2, sort_order: 0,
    created_at: '2026-01-01T00:00:00.000Z', updated_at: '2026-01-01T00:00:00.000Z',
    last_synced_at: '2026-01-01T00:00:00.000Z', last_error: null,
  };
  return {
    saved,
    async getAllAsync() { return [saved]; },
    async getFirstAsync(sql) {
      if (/SELECT id, name, url FROM subscriptions/.test(sql)) return { id: 1, name: saved.name, url: saved.url };
      if (/SELECT\s+id, name, url, enabled, status/.test(sql)) return saved;
      return null;
    },
    async runAsync(sql, ...args) {
      statements.push({ sql, args });
      if (/SET status = 'ready'/.test(sql)) {
        saved.status = 'ready'; saved.last_error = null; saved.source_count = args[1];
      }
      if (/SET status = 'error'/.test(sql)) {
        saved.status = 'error'; saved.last_error = args[1];
      }
      return { changes: 1, lastInsertRowId: 1 };
    },
    async withTransactionAsync(action) { await action(); },
  };
}

async function main() {
  const { refreshSubscription, refreshAllSubscriptions } = require(path.join(root, 'src/services/subscriptions.ts'));
  database = makeDatabase();
  statements.length = 0;
  configResult = {
    name: '刷新后的订阅',
    yingxiaPorts: { KeepA: '../ports/keep-a.js' },
    configOriginUrl: 'https://config.example.test/final/tvbox.json',
    sites: [
      { siteKey: 'keep-a', name: '保留源', api: 'https://a.example.test/api', siteType: 1, apiKind: 'http-api', searchable: true, quickSearch: true, filterable: true, ext: null, raw: { key: 'keep-a' } },
      { siteKey: 'new-b', name: '新增源', api: 'https://b.example.test/api', siteType: 1, apiKind: 'http-api', searchable: true, quickSearch: true, filterable: false, ext: null, raw: { key: 'new-b' } },
    ],
  };
  const refreshed = await refreshSubscription(1);
  assert.equal(refreshed.id, 1);
  assert.ok(statements.some((entry) => /ON CONFLICT\(subscription_id, site_key\) DO UPDATE/.test(entry.sql)));
  const sourceCleanup = statements.find((entry) => /DELETE FROM movie_sources/.test(entry.sql));
  assert.equal(sourceCleanup.args.length, 3);
  assert.deepEqual(sourceCleanup.args.slice(1), ['keep-a', 'new-b']);
  const metadataUpdate = statements.find((entry) => /yingxia_ports_json = \?,\s*config_origin_url = \?/.test(entry.sql));
  assert.ok(metadataUpdate, 'refresh must persist the subscription-level port map and final response URL');
  assert.equal(metadataUpdate.args[4], JSON.stringify({ KeepA: '../ports/keep-a.js' }));
  assert.equal(metadataUpdate.args[5], 'https://config.example.test/final/tvbox.json');
  assert.ok(statements.some((entry) => /SET name = \?,\s*status = 'ready'/.test(entry.sql)));

  const allReport = await refreshAllSubscriptions();
  assert.equal(allReport.succeeded.length, 1);
  assert.equal(allReport.failed.length, 0);

  database = makeDatabase();
  statements.length = 0;
  configResult = new Error('模拟网络故障');
  await assert.rejects(() => refreshSubscription(1), /模拟网络故障/);
  assert.equal(database.saved.status, 'error');
  assert.equal(database.saved.last_error, '模拟网络故障');
  assert.equal(statements.some((entry) => /INSERT INTO movie_sources/.test(entry.sql)), false,
    'a failed remote refresh must not replace existing movie source records');
  console.log('阶段 7 订阅刷新测试通过：10 项断言（稳定 ID、成功更新、失败保留旧数据）');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
