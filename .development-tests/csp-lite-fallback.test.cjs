const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  } }).outputText, filename);

const { withCspJarFallback } = require('../src/services/source-adapters/csp-lite-fallback.ts');
const source = { id: 1, subscription_id: 1, site_key: 'mixed', api: 'csp_Test' };
const work = { id: 'script-film', sourceId: 1, sourceKey: 'mixed', title: '测试剧', year: '2026' };
const jarWork = { ...work, id: 'jar-film' };
const scriptEpisode = { id: 'script-episode', name: '第2集', url: 'script-input', lineName: '脚本线路' };
const jarEpisode = { id: 'jar-episode', name: '02', url: 'jar-input', lineName: 'JAR 线路' };
const list = items => ({ items, page: 1, hasMore: false });
const fail = () => { throw new Error('QuickJS failed'); };
let jarSearches = 0;

const jar = {
  getCategories: async () => [{ id: 'jar-cat', name: '点播' }],
  getFilters: (_, id) => { assert.equal(id, 'jar-cat'); return []; },
  getCatalog: async (_, query) => { assert.equal(query.categoryId, 'jar-cat'); return list([jarWork]); },
  search: async () => { jarSearches++; return list([jarWork]); },
  getDetail: async (_, item) => { assert.equal(item.id, jarWork.id); return { ...jarWork, episodes: [jarEpisode] }; },
  getPlayback: async (_, episode) => {
    assert.equal(episode.id, jarEpisode.id);
    assert.equal(episode.url, jarEpisode.url);
    return { url: 'https://media.example.test/2.m3u8' };
  },
};
const primary = {
  getCategories: fail,
  search: async () => list([]),
  getDetail: async (_, item) => { assert.equal(item.id, work.id); return { ...work, episodes: [scriptEpisode] }; },
  getPlayback: fail,
};

async function main() {
  const port = withCspJarFallback(primary, jar);
  const [category] = await port.getCategories(source);
  assert.notEqual(category.id, 'jar-cat');
  await port.getFilters(source, category.id);
  const movies = await port.getCatalog(source, { categoryId: category.id });
  assert.notEqual(movies.items[0].id, jarWork.id);
  const detail = await port.getDetail(source, movies.items[0]);
  assert.equal((await port.getPlayback(source, detail.episodes[0])).url, 'https://media.example.test/2.m3u8');

  const other = { ...source, id: 2 };
  assert.deepEqual(await port.search(other, { keyword: 'none' }), list([]));
  assert.equal(jarSearches, 0);
  const scriptDetail = await port.getDetail(other, work);
  assert.equal((await port.getPlayback(other, scriptDetail.episodes[0])).url, 'https://media.example.test/2.m3u8');
  assert.equal(jarSearches, 1);
  const preferred = await port.search(other, { keyword: '测试剧' });
  assert.match(preferred.items[0].id, /^marco:jvm:/);
  assert.equal(jarSearches, 2);
  assert.match((await port.search(other, { keyword: '测试剧', page: 2 })).items[0].id, /^marco:jvm:/);
  assert.equal(jarSearches, 3);
  assert.deepEqual(await port.search({ ...other, subscription_synced_at: 'next' }, { keyword: 'none' }), list([]));
  console.log('CSP 自动回退通过，涵盖分类 ID、同剧同集匹配、冷却和订阅刷新。');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
