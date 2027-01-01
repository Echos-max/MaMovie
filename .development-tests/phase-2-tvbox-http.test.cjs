const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');

const root = path.resolve(__dirname, '..');
const originalLoad = Module._load;
const calls = [];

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
  if (request === 'expo-sqlite') return { openDatabaseAsync: async () => ({}) };
  if (request === 'expo' || request === 'expo-modules-core') {
    return { requireOptionalNativeModule: () => ({
      createSession: async () => 'session', evaluate: async () => ({ status: 0, result: 'null' }),
      cancel: async () => true, destroySession: async () => true,
      initialize: async () => true, createPythonSession: async () => true,
      destroyPythonSession: async () => true,
    }) };
  }
  if (request === 'expo-file-system') return { Paths: { bundle: { uri: 'file:///mock/bundle' } } };
  if (request === 'marco-cpython') return {
    initializeCPython: async () => true, createPythonSession: async () => true,
    evaluatePython: async () => ({ output: '' }), destroyPythonSession: async () => true,
  };
  return originalLoad.call(this, request, parent, isMain);
};

function source(siteType, id = 1, ext = null) {
  return {
    id, subscription_id: 1, site_key: `site-${id}`, name: `源${id}`,
    api: 'https://api.example.test/provide/vod', site_type: siteType,
    api_kind: 'http-api', searchable: 1, quick_search: 1, filterable: 1,
    ext_json: ext === null ? null : JSON.stringify(ext), raw_json: '{}', sort_order: 0,
  };
}

function response(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => body,
  };
}

async function main() {
  const { tvboxHttpAdapter } = require(path.join(root, 'src/services/source-adapters/tvbox-http-adapter.ts'));
  const { parseTvBoxConfig } = require(path.join(root, 'src/services/subscription-parser.ts'));

  const {withSourceOperation} = require('../src/services/source-operation.ts');
  const controller = new AbortController();
  let aborted = false;
  global.fetch = async (_url, options) => new Promise((_, reject) => {
    options.signal.addEventListener('abort', () => { aborted=true; reject(new Error('cancelled')); }, {once:true});
  });
  const pending = tvboxHttpAdapter.getCatalog(withSourceOperation(source(1,900), {signal:controller.signal}), {});
  setTimeout(()=>controller.abort(), 5);
  await assert.rejects(()=>pending);
  assert.equal(aborted,true);
  // XML API categories/catalog/details use the same normalized movie model.
  global.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return response(`<?xml version="1.0"?><rss>
      <class><ty id="7">电影</ty><ty id="8">电视剧</ty><ty id="9">综艺</ty><ty id="10">纪录片</ty></class>
      <list page="1" pagecount="3" pagesize="24" recordcount="60">
      <video><id>xml-101</id><name><![CDATA[XML 测试影片]]></name>
      <pic>/images/xml.jpg</pic><year>2026</year><des><![CDATA[XML 详情简介]]></des>
      <dl><dd flag="线路A"><![CDATA[第 1 集$https://media.example/one.m3u8?a=1&b=2#第 2 集$https://media.example/two.m3u8]]></dd>
      <dd flag="线路B">正片$https://media.example/main.m3u8</dd></dl>
      </video></list></rss>`);
  };
  const xml = source(0, 11);
  const categories = await tvboxHttpAdapter.getCategories(xml);
  assert.deepEqual(categories.map(x=>x.id), ['7','8','9','10']);
  assert.equal(categories[0].name, '电影');
  const catalog = await tvboxHttpAdapter.getCatalog(xml, { categoryId: '7', page: 1 });
  assert.equal(catalog.items[0].id, 'xml-101');
  assert.equal(catalog.items[0].title, 'XML 测试影片');
  assert.equal(catalog.items[0].posterUrl, 'https://api.example.test/images/xml.jpg');
  assert.equal(catalog.hasMore, true);
  const xmlCatalogCall = calls.find((url) => url.searchParams.get('t') === '7');
  assert.equal(xmlCatalogCall.searchParams.get('ac'), 'videolist');
  const detail = await tvboxHttpAdapter.getDetail(xml, catalog.items[0]);
  assert.equal(detail.overview, 'XML 详情简介');
  assert.equal(detail.episodes.length, 3);
  assert.equal(detail.episodes[0].url, 'https://media.example/one.m3u8?a=1&b=2');
  assert.equal(detail.episodes[0].lineName, '线路A');
  assert.equal(detail.episodes[2].lineName, '线路B');
  assert.equal(calls.at(-1).searchParams.get('ac'), 'videolist');

  // An explicit standard HTTP endpoint is a runnable independent DIY CSP port.
  const { cspAdapter } = require(path.join(root, 'src/services/source-adapters/csp-adapter.ts'));
  const diy = {...source(3, 73, {protocol:'tvbox',type:0,api:'/provide/vod'}),
    api:'csp_DiyVodGuard',api_kind:'csp-plugin',subscription_config_origin_url:'https://api.example.test/config.json'};
  assert.equal(cspAdapter.getCapabilities(diy).catalog.status,'supported');
  assert.equal(cspAdapter.getCapabilities({...diy,ext_json:null}).catalog.status,'pending');
  assert.equal((await cspAdapter.getCategories(diy))[0].id,'7');
  const diyItems = await cspAdapter.getCatalog(diy,{categoryId:'7',page:1});
  assert.equal(diyItems.items[0].sourceId,73);
  const diyDetail = await cspAdapter.getDetail(diy,diyItems.items[0]);
  assert.equal((await cspAdapter.getPlayback(diy,diyDetail.episodes[0])).url,'https://media.example/one.m3u8?a=1&b=2');
  assert.equal((await cspAdapter.search(diy,{keyword:'测试'})).items.length,1);
  const generic = { ...diy, id:74, api:'csp_NewCatalogGuard' };
  const genericItems = await cspAdapter.getCatalog(generic,{categoryId:'8',page:1});
  assert.equal(genericItems.items[0].sourceId,74);
  const genericDetail = await cspAdapter.getDetail(generic,genericItems.items[0]);
  assert.equal((await cspAdapter.getPlayback(generic,genericDetail.episodes[1])).url,'https://media.example/two.m3u8');
  assert.equal(cspAdapter.getCapabilities({...generic,ext_json:'{"url":"https://example.test"}'}).catalog.status,'pending');
  assert.equal(cspAdapter.getCapabilities({...generic,ext_json:'{"protocol":"tvbox","api":"https://u:p@example.test/vod"}'}).catalog.status,'pending');

  // Type 1 uses structured `f` while retaining legacy direct filter params.
  global.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return response(JSON.stringify({ list: [], page: 1, pagecount: 1, total: 0 }));
  };
  const type1 = source(1, 21);
  await tvboxHttpAdapter.getCatalog(type1, { filters: { area: '日本', year: '2026' } });
  const type1Call = calls.at(-1);
  assert.deepEqual(JSON.parse(type1Call.searchParams.get('f')), { area: '日本', year: '2026' });
  assert.equal(type1Call.searchParams.get('area'), '日本');

  // Type 2 must not silently add the JSON filter payload.
  const type2 = source(2, 22);
  await tvboxHttpAdapter.getCatalog(type2, { filters: { area: '日本' } });
  assert.equal(calls.at(-1).searchParams.has('f'), false);

  // Explicit legacy mode keeps the old Base64-encoded site extension contract.
  const ext = { token: '影视源扩展', region: 'jp' };
  const type4 = {...source(4, 24, ext), raw_json: JSON.stringify({t4Mode:'legacy'})};
  await tvboxHttpAdapter.getCategories(type4);
  const type4HomeCall = calls.at(-1);
  assert.equal(type4HomeCall.searchParams.get('filter'), 'true');
  assert.equal(Buffer.from(type4HomeCall.searchParams.get('ext'), 'base64').toString('utf8'), JSON.stringify(ext));

  global.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    return response(JSON.stringify({ url: 'https://cdn.example.test/video.m3u8', header: { Referer: 'https://source.example.test/' } }));
  };
  const resolved = await tvboxHttpAdapter.getPlayback(type4, {
    id: 'ep1', name: '第1集', url: 'https://api.example.test/watch/abc', lineId: 'l1', lineName: 'qq',
  });
  assert.equal(resolved.url, 'https://cdn.example.test/video.m3u8');
  assert.equal(resolved.headers.Referer, 'https://source.example.test/');
  const playCall = calls.at(-1);
  assert.equal(playCall.searchParams.get('play'), 'https://api.example.test/watch/abc');
  assert.equal(playCall.searchParams.get('flag'), 'qq');
  assert.equal(Buffer.from(playCall.searchParams.get('ext'), 'base64').toString('utf8'), JSON.stringify(ext));

  // Existing JSON API remains on the tested list/detail/direct-play behavior.
  global.fetch = async (input) => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.searchParams.get('ac') === 'list') {
      return response(JSON.stringify({ class: [{ type_id: '1', type_name: '电影' }], list: [{ vod_id: '1', vod_name: '回归测试影片' }] }));
    }
    if (url.searchParams.get('ac') === 'detail') {
      return response(JSON.stringify({ list: [{ vod_id: '1', vod_name: '回归测试影片', vod_play_from: '直链', vod_play_url: '第1集$https://cdn.example.test/one.m3u8' }] }));
    }
    return response(JSON.stringify({ list: [] }));
  };
  const type1Existing = source(1, 31);
  const oldCategories = await tvboxHttpAdapter.getCategories(type1Existing);
  const oldCatalog = await tvboxHttpAdapter.getCatalog(type1Existing, { categoryId: '1' });
  const oldDetail = await tvboxHttpAdapter.getDetail(type1Existing, oldCatalog.items[0]);
  assert.equal(oldCategories[0].name, '电影');
  assert.equal(oldDetail.episodes.length, 1);
  assert.equal((await tvboxHttpAdapter.getPlayback(type1Existing, oldDetail.episodes[0])).url, 'https://cdn.example.test/one.m3u8');

  // TVBox searchable/quickSearch default to enabled when omitted, while 0 is respected.
  const defaults = parseTvBoxConfig({ sites: [{ key: 'default-flags', name: '默认标记', type: 1, api: 'https://api.example.test/vod' }] });
  assert.equal(defaults.sites[0].searchable, true);
  assert.equal(defaults.sites[0].quickSearch, true);
  const explicitOff = parseTvBoxConfig({ sites: [{ key: 'off', type: 1, api: 'https://api.example.test/vod', searchable: 0, quickSearch: 0 }] });
  assert.equal(explicitOff.sites[0].searchable, false);
  assert.equal(explicitOff.sites[0].quickSearch, false);
  const stringType = parseTvBoxConfig({ sites: [{ key: 'string-type', type: '0', api: 'https://api.example.test/api.php/at/xml/' }] });
  assert.equal(stringType.sites[0].siteType, 0);
  const omittedType = source(null, 32);
  omittedType.api = 'https://api.example.test/api.php/at/xml/';
  await tvboxHttpAdapter.getCategories(omittedType);
  assert.equal(calls.at(-1).searchParams.get('ac'), 'list');
  await tvboxHttpAdapter.getCatalog(omittedType, { categoryId: '7' });
  assert.equal(calls.at(-1).searchParams.get('ac'), 'videolist');

  console.log('阶段 2 TVBox HTTP 兼容测试通过：含真实 XML / CDATA 解析');
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => {
  Module._load = originalLoad;
});
