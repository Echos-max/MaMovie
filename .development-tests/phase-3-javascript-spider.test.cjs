const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const fs = require('node:fs');
const vm = require('node:vm');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
let scriptText = '';
let scriptDownloads = 0;
const traces = [];
const nativeRequests = [];
let sessionsCreated = 0;
let sessionsDisposed = 0;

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

class FakeQuickJSSession {
  constructor() {
    const nativeRequest = (url, options = {}) => {
      nativeRequests.push({ url: String(url), options });
      return {
        ok: true,
        status: 200,
        statusText: 'OK',
        body: JSON.stringify({ ok: true }),
        headers: { 'content-type': 'application/json' },
        url: String(url),
      };
    };
    this.context = vm.createContext({
      __marcoNativeRequest: nativeRequest,
      __trace: traces,
      URL,
      setTimeout,
      clearTimeout,
    });
    sessionsCreated += 1;
  }

  async executeModule(code, moduleURL) {
    traces.push(['module', moduleURL]);
    const transformed = code.replace(
      /export\s+default\s+class\s+([A-Za-z_$][\w$]*)/,
      'globalThis.__marcoModuleDefault = class $1',
    );
    await vm.runInContext(transformed, this.context, { timeout: 5000 });
    await vm.runInContext(
      'globalThis.__marcoModuleNamespace = { default: globalThis.__marcoModuleDefault };',
      this.context,
      { timeout: 5000 },
    );
    return true;
  }

  async execute(code) {
    const result = await vm.runInContext(code, this.context, { timeout: 5000 });
    if (result === undefined || result === null) return null;
    const serialized = JSON.stringify(result);
    return serialized === undefined ? null : JSON.parse(serialized);
  }

  async dispose() {
    sessionsDisposed += 1;
    return true;
  }
}

Module._load = function (request, parent, isMain) {
  if (request === '../script-runtimes/quickjs-runtime') {
    return { createQuickJSRuntimeSession: async () => new FakeQuickJSSession() };
  }
  if (request === '../source-script-url') {
    return { resolveSourceScriptUrl: async source => new URL(source.api.includes('local-spider.invalid') ? source.api : 'https://example.test/spider.js') };
  }
  return originalLoad.call(this, request, parent, isMain);
};

const originalFetch = global.fetch;
global.fetch = async (input) => {
  assert.equal(String(input), 'https://example.test/spider.js');
  scriptDownloads += 1;
  return {
    ok: true,
    status: 200,
    text: async () => scriptText,
  };
};

function source(id = 1, overrides = {}) {
  return {
    id,
    subscription_id: 1,
    site_key: `js-${id}`,
    name: `JS 测试源 ${id}`,
    api: 'https://example.test/spider.js',
    site_type: 3,
    api_kind: 'javascript',
    searchable: 1,
    quick_search: 1,
    filterable: 1,
    ext_json: JSON.stringify('extension-token'),
    raw_json: JSON.stringify({ headers: { Authorization: 'Bearer test' } }),
    sort_order: 0,
    ...overrides,
  };
}

async function main() {
  const { javascriptSpiderAdapter } = require(path.join(root, 'src/services/source-adapters/javascript-spider-adapter.ts'));
  assert.equal(javascriptSpiderAdapter.getCapabilities(source(90, { api: 'https://example.test/spider.mjs' })).catalog.status, 'supported');
  assert.equal(javascriptSpiderAdapter.getCapabilities(source(91, { api: 'https://example.test/spider.cjs' })).catalog.status, 'supported');

  // Classic CatVod scripts packaged through module.exports and require('catvod').
  scriptText = String.raw`
const { Spider } = require('catvod');
module.exports = class DemoSpider extends Spider {
  async init(ext) { this.extend = ext; globalThis.__trace.push(['init', ext]); }
  async homeContent(filter) {
    globalThis.__trace.push(['home', filter]);
    const response = await this.net.req('https://api.example.test/home');
    return { class: [{ type_id: '1', type_name: response.error ? '错误' : '电影' }, { type_id: '2', type_name: '电视剧' }, {type_id:'variety',type_name:'综艺'}, {type_id:'docs',type_name:'纪录片'}] };
  }
  async categoryContent(tid, pg, filter, extend) {
    globalThis.__trace.push(['category', tid, pg, filter, extend]);
    return { page: Number(pg), pagecount: 2, list: [{ vod_id: 'v1', vod_name: '测试影片', vod_pic: 'https://img.example.test/a.jpg', vod_year: '2026' }] };
  }
  async searchContent(key, quick, pg) {
    globalThis.__trace.push(['search', key, quick, pg]);
    return { pagecount: 1, list: [{ vod_id: 'v2', vod_name: '搜索影片' }] };
  }
  async detailContent(ids) {
    globalThis.__trace.push(['detail', ids]);
    return { list: [{ vod_id: ids[0], vod_name: '测试影片详情', vod_content: '简介', vod_play_from: '主线', vod_play_url: '第1集$https://media.example.test/one.m3u8' }] };
  }
  async playerContent(flag, id, vipFlags) {
    globalThis.__trace.push(['player', flag, id, vipFlags]);
    return { parse: 0, url: { values: [{ n: '自动', v: id }], position: 0 }, header: { Referer: 'https://api.example.test/' } };
  }
  async destroy() { globalThis.__trace.push(['destroy']); }
};
`;

  const record = source();
  const categories = await javascriptSpiderAdapter.getCategories(record);
  assert.deepEqual(categories.map(x=>x.id),['1','2','variety','docs']);
  assert.equal(categories[0].name, '电影');
  assert.ok(traces.some((row) => row[0] === 'init' && row[1] === 'extension-token'));
  assert.ok(traces.some((row) => row[0] === 'home' && row[1] === true));
  assert.ok(traces.some((row) => row[0] === 'destroy'));
  assert.equal(nativeRequests.at(-1).url, 'https://api.example.test/home');
  assert.equal(nativeRequests.at(-1).options.headers.Authorization, 'Bearer test');

  const catalog = await javascriptSpiderAdapter.getCatalog(record, {
    categoryKey: 'movie', page: 2, filters: { area: '日本' },
  });
  assert.equal(catalog.items[0].title, '测试影片');
  assert.equal(catalog.items[0].sourceId, record.id);
  assert.equal(catalog.hasMore, false);
  assert.ok(traces.some((row) => row[0] === 'category' && row[1] === '1' && row[2] === '2' && row[3] === true && row[4].area === '日本'));

  const search = await javascriptSpiderAdapter.search(record, { keyword: '关键词', page: 3 });
  assert.equal(search.items[0].title, '搜索影片');
  assert.ok(traces.some((row) => row[0] === 'search' && row[1] === '关键词' && row[2] === true && row[3] === '3'));

  const noQuickSearch = source(2, { quick_search: 0 });
  await javascriptSpiderAdapter.search(noQuickSearch, { keyword: '快速搜索关闭' });
  assert.ok(traces.some((row) => row[0] === 'search' && row[1] === '快速搜索关闭' && row[2] === false));

  const item = catalog.items[0];
  const detail = await javascriptSpiderAdapter.getDetail(record, item);
  assert.equal(detail.title, '测试影片详情');
  assert.equal(detail.overview, '简介');
  assert.equal(detail.episodes[0].url, 'https://media.example.test/one.m3u8');

  const playback = await javascriptSpiderAdapter.getPlayback(record, detail.episodes[0]);
  assert.equal(playback.url, 'https://media.example.test/one.m3u8');
  assert.equal(playback.headers.Authorization, 'Bearer test');
  assert.equal(playback.headers.Referer, 'https://api.example.test/');

  // The alternative __jsEvalReturn() entry point can expose a plain Spider object.
  scriptText = String.raw`
globalThis.__jsEvalReturn = function () {
  return {
    homeContent: function () { return { class: [{ type_id: '9', type_name: '电影' }] }; },
    categoryContent: function () { return { list: [{ vod_id: 'x', vod_name: 'EvalReturn 影片' }] }; },
    searchContent: function () { return { list: [] }; },
    detailContent: function (ids) { return { list: [{ vod_id: ids[0], vod_name: 'EvalReturn 详情' }] }; },
    playerContent: function (flag, id) { return { url: id }; }
  };
};
`;
  const evalRecord = source(3);
  const evalCatalog = await javascriptSpiderAdapter.getCatalog(evalRecord, { categoryId: '9', page: 1 });
  assert.equal(evalCatalog.items[0].title, 'EvalReturn 影片');

  // An untouched empty CommonJS default must not mask a global Spider class.
  scriptText = String.raw`
class Spider {
  homeContent() { return { class: [{ type_id: '1', type_name: '电影' }] }; }
  categoryContent() { return { list: [] }; }
  searchContent() { return { list: [] }; }
  detailContent(ids) { return { list: [{ vod_id: ids[0], vod_name: 'Global Spider' }] }; }
  playerContent(flag, id) { return { url: id }; }
}
`;
  const globalRecord = source(4);
  const globalCategories = await javascriptSpiderAdapter.getCategories(globalRecord);
  assert.equal(globalCategories[0].name, '电影');

  // Static ES Module entry points use the native module execution path.
  scriptText = String.raw`
export default class ModuleSpider {
  async init(ext) { this.ext = ext; globalThis.__trace.push(['module-init', ext]); }
  homeContent() { return { class: [{ type_id: 'm1', type_name: '电影' }] }; }
  categoryContent() { return { list: [{ vod_id: 'module-v1', vod_name: 'ESM 影片' }] }; }
  searchContent() { return { list: [] }; }
  detailContent(ids) { return { list: [{ vod_id: ids[0], vod_name: 'ESM 详情' }] }; }
  playerContent(flag, id) { return { url: id }; }
}
`;
  const moduleRecord = source(5);
  const moduleCategories = await javascriptSpiderAdapter.getCategories(moduleRecord);
  assert.equal(moduleCategories[0].name, '电影');
  assert.ok(traces.some((row) => row[0] === 'module' && row[1] === 'https://example.test/spider.js'));
  assert.ok(traces.some((row) => row[0] === 'module-init' && row[1] === 'extension-token'));

  const before = scriptDownloads;
  const moduleBefore = traces.filter(row => row[0] === 'module').length;
  const local = source(6, { api_kind:'csp-plugin', api:'https://local-spider.invalid/extension.cjs',
    local_script_text:"module.exports = { homeContent() { return {class:[{type_id:'local',type_name:'本地 CJS'}]}; } };" });
  assert.equal((await javascriptSpiderAdapter.getCategories(local))[0].name,'本地 CJS');
  assert.equal(scriptDownloads,before,'local script must not be downloaded');
  assert.equal(traces.filter(row => row[0] === 'module').length,moduleBefore,'explicit CJS uses the classic host');

  assert.equal(scriptDownloads, 5, 'each source should download its own remote script once');
  const hybrid = {...source(87),local_script_text: `module.exports = Object.freeze({
    homeContent(){throw Error('full home');},
    home(){return {class:[{type_id:'mixed',type_name:'测试'}]};},
    category(tid,pg){if(pg!==2)throw Error('numeric page');return {list:[{vod_id:'abc',vod_name:'混合'}]};},
    detailContent(){throw Error('full detail');},
    detail(id){if(id!=='abc')throw Error('expected ID');return {list:[{vod_name:'详情',vod_play_url:'第2集$opaque'}]};},
    play(flag,id){if(id!=='opaque')throw Error('expected opaque');return {url:'https://cdn.example.test/v.m3u8'};}
  })`};
  assert.equal((await javascriptSpiderAdapter.getCategories(hybrid))[0].id,'mixed');
  const mixed = await javascriptSpiderAdapter.getCatalog(hybrid,{categoryId:'mixed',page:2});
  const mixedDetail = await javascriptSpiderAdapter.getDetail(hybrid,mixed.items[0]);
  assert.equal(mixedDetail.title,'详情');
  assert.equal((await javascriptSpiderAdapter.getPlayback(hybrid,mixedDetail.episodes[0])).url,'https://cdn.example.test/v.m3u8');
  const playerAlias = { ...hybrid, id: 88, local_script_text: hybrid.local_script_text.replace('play(flag,id)', 'player(flag,id)') };
  assert.equal((await javascriptSpiderAdapter.getPlayback(playerAlias,mixedDetail.episodes[0])).url,'https://cdn.example.test/v.m3u8');
  const zip = { ...source(89), api: 'https://local-spider.invalid/root/entry.cjs',
    local_script_text: "const helper = require('./sub/helper'); module.exports = { home() { return { class: [{ type_id: 'zip', type_name: helper.title }] }; } };",
    local_script_files: {
      'root/sub/helper.js': "module.exports = require('kit');",
      'root/node_modules/kit/package.json': '{"exports":{".":{"require":"./lib/start.cjs"}},"main":"./unused.js"}',
      'root/node_modules/kit/lib/start.cjs': "module.exports = JSON.parse(require('node:fs').readFileSync('../../../settings.json', 'utf8'));",
      'root/settings.json': '{"title":"本地依赖"}',
    },
  };
  assert.equal((await javascriptSpiderAdapter.getCategories(zip))[0].name, '本地依赖');
  const asyncZip = {...zip,id:92,local_script_text:"module.exports = { async home() { const fs = require('node:fs/promises'); const files = await fs.readdir(__dirname); const title = await fs.readFile('./' + files.find(name => name === 'name.txt'),'utf8'); if (!require.resolve('kit').endsWith('/lib/start.cjs')) throw Error('resolve'); return {class:[{type_id:'zip',type_name:title}]};} };",
    local_script_files:{...zip.local_script_files,'root/name.txt':'ZIP text'}};
  assert.equal((await javascriptSpiderAdapter.getCategories(asyncZip))[0].name,'ZIP text');
  const extUrl = 'https://local-spider.invalid/__ext__/test.json';
  const bundledExt = { ...zip, id: 91, ext_json: JSON.stringify(extUrl),
    raw_json: JSON.stringify({ marcoPackageExt: { [extUrl]: '{"label":"附件"}' } }),
    local_script_text: "module.exports = { async init(ext) { this.settings = await net.json(ext); }, home() { return { class: [{ type_id: 'zip', type_name: this.settings.label }] }; } };",
  };
  const beforeExt = nativeRequests.length;
  assert.equal((await javascriptSpiderAdapter.getCategories(bundledExt))[0].name, '附件');
  assert.equal(nativeRequests.length, beforeExt);
  await assert.rejects(javascriptSpiderAdapter.getCategories({
    ...zip, id: 90, local_script_files: {},
  }), /ZIP dependency not found/);
  assert.equal(sessionsCreated, sessionsDisposed, 'each QuickJS session must be disposed');
  console.log('阶段 3 JavaScript Spider 适配测试通过，含复合导出与短方法优先级');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  global.fetch = originalFetch;
  Module._load = originalLoad;
});
