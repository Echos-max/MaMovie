const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (mod, filename) => mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS },
  }).outputText, filename);
const { downloadSpiderScript, scriptByteLength } = require('../src/services/source-adapters/script-download.ts');
const { SourceCache } = require('../src/services/source-adapters/source-cache.ts');
const url = new URL('https://example.test/entry.js');
async function main() {
  assert.equal(scriptByteLength('A电影🎬'), 11);
  const options = { 'X-Test': 'fixture' };
  const run = (max = 20, timeout = 1000) => downloadSpiderScript(url, options, '测试脚本', max, timeout);
  global.fetch = async (requested, init) => {
    assert.equal(requested, url.toString());
    assert.equal(init.headers['X-Test'], 'fixture');
    return { ok: true, url: 'https://cdn.example.test/deep/entry.mjs', text: async () => '\uFEFFexport{}' };
  };
  const result = await run();
  assert.equal(result.url.toString(), 'https://cdn.example.test/deep/entry.mjs');
  assert.equal(result.script, 'export{}');
  global.fetch = async () => ({ ok: true, text: async () => '电影电影' });
  await assert.rejects(run(10), /超过/);
  global.fetch = async () => ({ ok: true, headers: {get: () => '21'}, text: async () => { throw Error('should not read'); } });
  await assert.rejects(run(), /超过/);
  global.fetch = async () => ({ ok: true, text: async () => '<html>oops</html>' });
  await assert.rejects(run(), /HTML/);
  global.fetch = async () => ({ ok: true, text: async () => ' ' });
  await assert.rejects(run(), /为空/);
  global.fetch = async () => ({ ok: false, status: 503 });
  await assert.rejects(run(), /503/);
  global.fetch = async () => ({ ok: true, url: 'http://example.test/entry.js', text: async () => 'export{}' });
  await assert.rejects(run(), /不安全/);
  global.fetch = async () => new Response('export{}', {status:200});
  assert.equal((await run()).script,'export{}');
  global.fetch = async () => new Response('x'.repeat(21),{status:200});
  await assert.rejects(run(), /超过/);
  global.fetch = async () => ({ ok: true, url: 'file:///entry.js', text: async () => 'export{}' });
  await assert.rejects(run(), /HTTP\/HTTPS/);
  global.fetch = async (_, init) => new Promise((_, reject) =>
    init.signal.addEventListener('abort', () => reject(Error('aborted')), { once: true }));
  await assert.rejects(run(20, 5), /超时/);
  const cache = new SourceCache(2);
  const source = { id: 1, subscription_id: 1, site_key: 'a', api: './a.js' };
  const second = { ...source, id: 2 };
  const third = { ...source, id: 3 };
  cache.set(source, 'one'); cache.set(second, 'two');
  assert.equal(cache.get(source), 'one');
  cache.set(third, 'three');
  assert.equal(cache.get(second), undefined);
  assert.equal(cache.get(source), 'one');
  assert.equal(cache.get({ ...source, subscription_id: 2 }), undefined);
  assert.equal(cache.get({ ...source, site_key: 'other' }), undefined);
  assert.equal(cache.get({ ...source, subscription_synced_at: 'new' }), undefined);
  console.log('入口脚本下载、UTF-8 大小限制、重定向、失败分支和 LRU 源隔离测试通过。');
}
main().catch(e => { console.error(e); process.exitCode = 1; });
