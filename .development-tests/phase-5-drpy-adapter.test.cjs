const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const vm = require('node:vm');
let ts;
try { ts = require('typescript'); }
catch { ts = require('typescript'); }

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
let engineScript = '';
let ruleScript = '';
let expectedEngineUrl = 'https://config.example.test/lib/drpy2.min.js';
let expectedRuleUrl = 'https://config.example.test/js/site-rule.js';
const downloads = [];
let disposed = 0;
const moduleUrls = [];
const requests = [];

require.extensions['.ts'] = (module, filename) => {
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020, esModuleInterop: true },
    fileName: filename,
  }).outputText;
  module._compile(output, filename);
};

class FakeQuickJSSession {
  constructor() {
    const nativeRequest = (url, options = {}) => {
      requests.push({ url: String(url), options });
      let body = '';
      if (String(url).includes('/series-list/')) {
        body = JSON.stringify({data:{items:[{name:'测试剧',cover:'/drama.jpg',id:'42',year:'2026'}]}});
      } else if (String(url).includes('/series/42')) {
        body = '<h1>示例连续剧</h1><span>线路 A</span><span>线路 B</span>' +
          '<section><a href="/a/1.m3u8">第1集</a><a href="/a/2.m3u8">第2集</a></section>' +
          '<section><a href="/b/1.m3u8">第1集</a><a href="/b/2.m3u8">第2集</a></section>';
      } else if (String(url).includes('/category/')) {
        body = '<ul class="vod-list"><li><a href="/detail/film-1">测试电影</a><img alt="Poster" src="/poster.jpg"><span>2026</span></li></ul>';
      } else if (String(url).includes('/search/')) {
        body = '<ul class="vod-list"><li><a href="/detail/search-1">搜索电影</a><img alt="Search poster" src="/search.jpg"><span>2025</span></li></ul>';
      } else if (String(url).includes('/detail/')) {
        body = '<h1>测试电影详情</h1><img src="/detail.jpg"><div class="content">剧情简介</div><div class="episodes"><a href="/play/ep1">第1集</a><a href="/play/ep2">第2集</a></div>';
      } else {
        body = '<html></html>';
      }
      return { ok: true, status: 200, statusText: 'OK', body, headers: { 'content-type': 'text/html' }, url: String(url) };
    };
    this.context = vm.createContext({ __marcoNativeRequest: nativeRequest, URL, setTimeout, clearTimeout, console });
  }
  async execute(code) {
    const result = await vm.runInContext(code, this.context, { timeout: 5000 });
    if (result === undefined || result === null) return null;
    const serialized = JSON.stringify(result);
    return serialized === undefined ? null : JSON.parse(serialized);
  }
  async executeModule(code, url) {
    moduleUrls.push(url);
    // This VM test verifies dispatch only. Actual ESM linking lives in
    // quickjs-port.test.cjs, executed by the compiled C harness.
    const stripped = code.replace(/^import[^;]+;\s*/m, '');
    await this.execute(stripped);
    await this.execute('globalThis.__marcoModuleNamespace = { rule: globalThis.rule };');
  }
  async dispose() { disposed += 1; return true; }
}

Module._load = function (request, parent, isMain) {
  if (request === '../script-runtimes/quickjs-runtime') {
    return { createQuickJSRuntimeSession: async () => new FakeQuickJSSession() };
  }
  if (request === '../source-script-url') {
    return { resolveSourceScriptUrl: async (source) => new URL(source.api, 'https://config.example.test/subscription.json') };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const originalFetch = global.fetch;
global.fetch = async (input) => {
  const url = String(input);
  downloads.push(url);
  if (url === expectedEngineUrl) return { ok: true, status: 200, text: async () => engineScript };
  if (url === expectedRuleUrl) return { ok: true, status: 200, url: url.includes('esm-rule') ? 'https://redirect.example.test/rules/new.mjs' : url, text: async () => ruleScript };
  throw new Error(`Unexpected DRPY script URL: ${url}`);
};

function source(overrides = {}) {
  return {
    id: 77, subscription_id: 1, site_key: 'drpy_js_demo', name: 'Drpy 示例站',
    api: './lib/drpy2.min.js', site_type: 3, api_kind: 'drpy', searchable: 1,
    quick_search: 1, filterable: 1, ext_json: JSON.stringify('./js/site-rule.js'),
    raw_json: JSON.stringify({ headers: { 'X-Subscription': 'test' } }), sort_order: 0,
    ...overrides,
  };
}

async function main() {
  const { drpyAdapter } = require(path.join(root, 'src/services/source-adapters/drpy-adapter.ts'));
  const record = source();
  assert.equal(drpyAdapter.supports(record), true);
  assert.equal(drpyAdapter.supports(source({ api:'lib/drpy2.min.js', ext_json:JSON.stringify('js/site-rule.js') })), true);
  assert.equal(drpyAdapter.getCapabilities(record).catalog.status, 'supported');

  engineScript = `globalThis.__drpyEngineTestMarker = 'engine-ready';`;
  ruleScript = String.raw`
if (globalThis.__drpyEngineTestMarker !== 'engine-ready' || globalThis.__marcoDrpyEngineLoaded !== true) {
  throw new Error('DRPY engine must execute before the ext rule.');
}
var rule = {
  title: 'Drpy 测试站',
  host: 'https://video.example.test',
  class_name: '电影&电视剧&综艺&纪录片',
  class_url: '1&2&show&docs',
  url: '/category/fyclass/page/fypage',
  searchUrl: '/search/**/page/fypage',
  searchable: 2,
  limit: 20,
  一级: 'ul.vod-list&&a&&Text;img&&src;span&&Text;a&&href',
  搜索: '*',
  二级: {
    title: 'h1&&Text',
    img: 'img&&src',
    content: 'div.content&&Text',
    lists: 'div.episodes&&a',
    list_url: 'href',
    list_text: 'Text'
  },
  lazy: function(input) { return { parse: 0, url: input, header: { Referer: 'https://video.example.test/' } }; }
};
`;

  const categories = await drpyAdapter.getCategories(record);
  assert.deepEqual(categories.map(c=>c.id),['1','2','show','docs']);
  assert.equal(categories[0].id, '1');
  assert.equal(categories[1].name, '电视剧');

  const catalog = await drpyAdapter.getCatalog(record, { categoryKey: 'movie', page: 2 });
  assert.equal(catalog.items.length, 1);
  assert.equal(catalog.items[0].title, '测试电影');
  assert.equal(catalog.items[0].posterUrl, 'https://video.example.test/poster.jpg');
  assert.equal(catalog.items[0].detailUrl, 'https://video.example.test/detail/film-1');
  assert.ok(requests.some((item) => item.url === 'https://video.example.test/category/1/page/2'));

  const search = await drpyAdapter.search(record, { keyword: '星际', page: 1 });
  assert.equal(search.items[0].title, '搜索电影');
  assert.ok(requests.some((item) => item.url === 'https://video.example.test/search/%E6%98%9F%E9%99%85/page/1'));

  const detail = await drpyAdapter.getDetail(record, catalog.items[0]);
  assert.equal(detail.title, '测试电影详情');
  assert.equal(detail.overview, '剧情简介');
  assert.equal(detail.episodes.length, 2);
  assert.equal(detail.episodes[0].url, 'https://video.example.test/play/ep1');

  const playback = await drpyAdapter.getPlayback(record, detail.episodes[0]);
  assert.equal(playback.url, 'https://video.example.test/play/ep1');
  assert.equal(playback.headers.Referer, 'https://video.example.test/');

  const missingExt = source({ ext_json: null });
  assert.equal(drpyAdapter.supports(missingExt), true);
  assert.equal(drpyAdapter.getCapabilities(missingExt).catalog.status, 'pending');

  assert.equal(downloads.filter((url) => url === expectedEngineUrl).length, 1, 'DRPY engine should be cached within the TTL');
  assert.equal(downloads.filter((url) => url === expectedRuleUrl).length, 1, 'ext rule should be cached within the TTL');
  assert.equal(disposed, 5);

  const esmRecord = source({
    id: 78,
    ext_json: JSON.stringify('https://config.example.test/js/esm-rule.js'),
  });
  expectedRuleUrl = 'https://config.example.test/js/esm-rule.js';
  ruleScript = `import { load } from 'cheerio';\nvar rule = { title: 'ESM rule', class_name:'纪录片',class_url:'docs' };`;
  assert.equal((await drpyAdapter.getCategories(esmRecord))[0].id, 'docs');
  assert.deepEqual(moduleUrls, ['https://redirect.example.test/rules/new.mjs']);
  assert.equal(disposed, 6, 'ESM session was disposed');
  assert.equal(downloads.filter((url) => url === expectedEngineUrl).length, 2, 'a different source record loads its own engine cache entry');

  const engineFailureRecord = source({ id: 79, ext_json: JSON.stringify('https://config.example.test/js/engine-failure-rule.js') });
  expectedRuleUrl = 'https://config.example.test/js/engine-failure-rule.js';
  engineScript = 'throw new Error(\"DRPY engine bootstrap failure\");';
  ruleScript = `var rule = { title: 'must not load after engine failure' };`;
  await assert.rejects(() => drpyAdapter.getCategories(engineFailureRecord), /DRPY engine bootstrap failure/);
  assert.equal(disposed, 7, 'a session is disposed when DRPY engine initialization fails');

  const local = source({id:83,ext_json:null,api:'https://local-spider.invalid/entry.js',local_script_text:`
    var rule = {host:'https://series.example.test',class_name:'电影&剧集',class_url:'1&2',
      url:'/series-list/fyclass/fypage/fyfilter[/series-list/fyclass/first/fyfilter]',
      filter_url:"{{fl.year or 'all'}}",detailUrl:'/series/fyid',
      一级:'json:$.data.items;name;cover;;id;year',
      二级:{title:'h1&&Text',tabs:'span',lists:'section:eq(#id)&&a',list_url:'href',list_text:'Text'}
    };
  `});
  const count = downloads.length;
  const series = await drpyAdapter.getCatalog(local,{categoryId:'2',page:1});
  assert.equal(requests.at(-1).url,'https://series.example.test/series-list/2/first/all');
  assert.equal(series.items[0].detailUrl,'https://series.example.test/series/42');
  assert.equal(series.items[0].posterUrl,'https://series.example.test/drama.jpg');
  await drpyAdapter.getCatalog(local,{categoryId:'2',page:2,filters:{year:'2025'}});
  assert.equal(requests.at(-1).url,'https://series.example.test/series-list/2/2/2025');
  const full = await drpyAdapter.getDetail(local,series.items[0]);
  assert.deepEqual(full.episodes.map(e=>e.lineName),['线路 A','线路 A','线路 B','线路 B']);
  assert.equal((await drpyAdapter.getPlayback(local,full.episodes[3])).url,'https://series.example.test/b/2.m3u8');
  assert.equal(downloads.length,count);
  const direct = {...local,id:84,local_script_text:`
    __drpy.home=()=>({class:[{type_id:'show',type_name:'剧集'}]});
    __drpy.category=(tid,pg,filter,ext)=>({list:[{vod_id:'show-1',vod_sub:'别名,Alias',vod_name:tid+'-'+pg+'-'+ext.year}]});
    __drpy.detail=id=>({list:[{vod_id:id,vod_name:'片名',vod_play_url:'第1集$https://media.example.test/1.m3u8#第2集$abc-123/45?#第3集$/media/3.mp4'}]});
    __drpy.play=(flag,id)=>({url:id==='abc-123/45?'?'https://media.example.test/2.m3u8':id});
  `};
  const [group] = await drpyAdapter.getCategories(direct);
  const directPage = await drpyAdapter.getCatalog(direct,{categoryId:group.id,page:1,filters:{year:'2025'}});
  assert.equal(directPage.items[0].title,'show-1-2025');
  assert.deepEqual(directPage.items[0].aliases,['别名','Alias']);
  const [episode,opaque,relative] = (await drpyAdapter.getDetail(direct,directPage.items[0])).episodes;
  assert.equal(opaque.url,'abc-123/45?');
  assert.equal((await drpyAdapter.getPlayback(direct,opaque)).url,'https://media.example.test/2.m3u8');
  assert.match(relative.url,/^https?:\/\/[^/]+\/media\/3\.mp4$/);
  assert.equal((await drpyAdapter.getPlayback(direct,episode)).url,'https://media.example.test/1.m3u8');
  const zipped = { ...local, id:85, api:'https://local-spider.invalid/rules/show.js', local_engine_path:'engine/drpy.js',
    local_engine_text:"globalThis.fixtureEngine = require('settings/labels').name;",
    local_script_text:"var rule = {class_name: fixtureEngine + require('./labels.json').suffix, class_url: 'zip'};",
    local_script_files: {
      'node_modules/settings/package.json': '{"exports":{"./labels":{"require":"./labels.cjs"}}}',
      'node_modules/settings/labels.cjs': "module.exports = {name: require('node:fs').readFileSync('./name.txt').trim()};",
      'node_modules/settings/name.txt': 'ZIP\n',
      'rules/labels.json': '{"suffix":"剧集"}',
    },
  };
  assert.deepEqual(await drpyAdapter.getCategories(zipped), [{id:'zip',name:'ZIP剧集'}]);

  console.log('DRPY 适配器测试通过：引擎与 ext 独立下载、缓存、执行顺序、分类、目录、搜索、详情、剧集、播放、Header、ESM 边界及 Session 清理');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
  global.fetch = originalFetch;
});
