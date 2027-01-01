const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => {
  const input = fs.readFileSync(filename, 'utf8');
  module._compile(ts.transpileModule(input, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
    fileName: filename,
  }).outputText, filename);
};
const load = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === '../script-runtimes/quickjs-runtime' || request === 'expo-sqlite') return {};
  return load.call(this, request, parent, isMain);
};

const { parseTvBoxConfig } = require('../src/services/subscription-parser.ts');
const { cspAdapter } = require('../src/services/source-adapters/csp-adapter.ts');
const { setCspJvmModuleLoader } = require('../src/services/source-adapters/csp-jvm-port.ts');

async function main() {
  const origin = 'https://example.test/config/source.json';
  const [site] = parseTvBoxConfig({ spider: '../plugins/catalog.dex', sites: [
    { key: 'catalog', name: 'Catalog', type: 3, api: 'csp_CatalogFixture', ext: '../data/settings.json' },
  ] }, origin).sites;
  const source = {
    id: 1, subscription_id: 1, site_key: site.siteKey, name: site.name, api: site.api,
    api_kind: site.apiKind, searchable: 1, filterable: 1,
    ext_json: JSON.stringify(site.ext), raw_json: JSON.stringify(site.raw),
    subscription_config_origin_url: origin,
  };
  assert.equal(cspAdapter.getCapabilities(source).catalog.status, 'pending');

  const item = { vod_id: 'fixture', vod_name: 'Fixture', vod_pic: './cover.jpg' };
  const calls = [];
  const results = {
    home: { class: [{ type_id: 'test', type_name: 'Test' }] },
    category: { list: [item], page: 1, pagecount: 2 },
    search: { list: [item] },
    detail: { list: [{ ...item, vod_play_from: 'Line', vod_play_url: 'First$https://example.test/video.mp4' }] },
    playback: { url: 'https://example.test/video.mp4', header: { Referer: origin } },
  };
  setCspJvmModuleLoader(() => ({
    supportsBundledPlugin: (name, archive, md5) =>
      name === 'com.github.catvod.spider.CatalogFixture' && archive === 'https://example.test/plugins/catalog.dex' && md5 === '',
    invokeBundledPlugin: async (_name, _archive, _md5, ext, operation, ...args) => {
      assert.equal(ext, 'https://example.test/data/settings.json');
      calls.push([operation, ...args]);
      return JSON.stringify(results[operation]);
    },
  }));
  assert.equal(cspAdapter.getCapabilities(source).catalog.status, 'supported');
  assert.equal(cspAdapter.getCapabilities({ ...source, api: 'csp_Unknown' }).catalog.status, 'pending');
  assert.equal((await cspAdapter.getCategories(source))[0].id, 'test');
  const catalog = await cspAdapter.getCatalog(source, { categoryId: 'test', page: 1, filters: { year: '2026' } });
  assert.equal(catalog.hasMore, true);
  assert.equal(catalog.items[0].posterUrl, 'https://example.test/plugins/cover.jpg');
  assert.deepEqual(calls[1].slice(0, 5), ['category', 'test', '1', true, { year: '2026' }]);
  assert.equal((await cspAdapter.search(source, { keyword: 'Fixture' })).items[0].id, 'fixture');
  const detail = await cspAdapter.getDetail(source, catalog.items[0]);
  assert.deepEqual(calls[3].at(-1), ['fixture']);
  const playback = await cspAdapter.getPlayback(source, detail.episodes[0]);
  assert.equal(playback.url, 'https://example.test/video.mp4');
  assert.equal(playback.headers.Referer, origin);
  const savedItem = { ...catalog.items[0], id: 'marco:jvm:fixture' };
  const pinnedSource = { ...source, csp_route: 'jvm' };
  const taggedDetail = await cspAdapter.getDetail(pinnedSource, savedItem);
  assert.equal(taggedDetail.id, savedItem.id);
  assert.deepEqual(calls.at(-1).at(-1), ['fixture']);
  assert.match(taggedDetail.episodes[0].id, /^marco:jvm:/);
  assert.equal((await cspAdapter.getPlayback(pinnedSource, taggedDetail.episodes[0])).url, playback.url);
  await assert.rejects(cspAdapter.getDetail({ ...source, csp_route: 'gateway' }, savedItem), /重新打开影片/);

  const { pluginTarget, pluginState, inspectCspPlugin, enableCspPlugin, matchingBindings, revokeCspPlugin,
    prepareCspPlugins, cspPreparationState,
    asCspSource }=require('../src/services/source-adapters/csp-jvm-plugins.ts');
  const pins=new Set();
  const entry='com.github.catvod.spider.CatalogFixture';
  const digest='c'.repeat(64);
  let invoked=0;
  let inspectCount=0;
  const fullModule={
    inspectPlugin:async(url,md5)=>{
      inspectCount++;
      assert.equal(url,'https://example.test/plugins/catalog.dex');
      assert.ok(md5 === '' || md5 === 'd9a7b9f8074eb7fac55ac64a5f045227');
      return JSON.stringify({format:'DEX',size:1000,sha256:digest,classes:[entry]});
    },
    trustedPluginFingerprint:binding=>pins.has(binding)?digest:'',
    enableTrustedPlugin:async(hash,bindings)=>{
      assert.equal(hash,digest);
      for(const binding of bindings) pins.add(binding);
    },
    revokeTrustedPlugin:async id=>{
      for(const pin of pins) if(JSON.parse(pin).sourceId===id) pins.delete(pin);
    },
    invokeTrustedPlugin:async(binding,operation)=>{
      assert.ok(pins.has(binding));
      invoked++;
      return JSON.stringify(results[operation]);
    },
  };
  const incompleteBridge = {...fullModule, invokeTrustedPlugin: undefined};
  setCspJvmModuleLoader(() => incompleteBridge);
  assert.equal(cspAdapter.getCapabilities(source).catalog.status, 'pending');
  assert.match(cspAdapter.getCapabilities(source).catalog.reason, /缺少执行订阅插件所需的接口/);
  assert.equal((await prepareCspPlugins([source])).skipped, 1);
  assert.equal(inspectCount, 0);
  setCspJvmModuleLoader(()=>fullModule);
  const zipBound = {...source,raw_json: JSON.stringify({
    ...JSON.parse(source.raw_json),
    marcoPackageExtFiles: {'https://local-spider.invalid/__ext__/entry.json': 1},
  })};
  assert.equal(cspAdapter.getCapabilities(zipBound).catalog.status, 'pending');
  assert.match(cspAdapter.getCapabilities(zipBound).catalog.reason, /ZIP 附件需要新版/);
  assert.equal((await prepareCspPlugins([zipBound, {...source,csp_route:'gateway'}, {...source,csp_route:'builtin'}])).skipped, 3);
  assert.equal(inspectCount, 0);
  assert.equal(pluginState(source),undefined);
  const report=await inspectCspPlugin(source);
  assert.equal(invoked,0);
  const peers=[source,{...source,id:2},{...source,id:3,subscription_id:2},{...source,id:4,api:'csp_Different'},
    {...source,id:5,raw_json:JSON.stringify({jar:'other.jar'})}];
  const bindings=matchingBindings(source,peers,report);
  assert.deepEqual(bindings.map(s=>JSON.parse(s).sourceId),[1,2]);
  await enableCspPlugin(report,bindings);
  assert.equal(pluginState(source).origin,'device');
  assert.equal(pluginState({...source,ext_json:'"changed"'}),undefined);
  assert.equal((await cspAdapter.getCategories(source))[0].id,'test');
  assert.equal(invoked,1);
  await revokeCspPlugin(source.id);
  assert.equal(pluginState(source),undefined);
  assert.equal(pluginState(peers[1]).fingerprint,digest);
  const direct={...source,api_kind:'java-plugin',api:'../plugins/catalog.dex',raw_json:'{}'};
  assert.equal(pluginTarget(direct).className,'');
  assert.equal(asCspSource(direct,entry).api,'csp_CatalogFixture');
  assert.equal(pluginTarget(direct,entry).archiveUrl,pluginTarget(source).archiveUrl);
  assert.equal(pluginTarget({...source,raw_json:'{"jar":"https://example.test/pkg;md5;invalid"}'}),undefined);
  const md5 = 'd9a7b9f8074eb7fac55ac64a5f045227';
  const localSites = parseTvBoxConfig({
    spider: './jar/plugin.jpg;md5;' + md5,
    sites: ['AppV7Dsx', 'AppV7Fz', 'AppV7Zjdr', 'AppV7Xyz', 'AppV7Mtq', 'AppV7Xhr'].map(config => ({
      key: config, api: 'csp_WexAppV7Guard', type: 3, ext: { config, proxyImg: false },
    })),
  }).sites.map((site, i) => ({
    ...source, id: i + 10, api: site.api, site_key: site.siteKey, subscription_config_origin_url: null,
    raw_json: JSON.stringify(site.raw), ext_json: JSON.stringify(site.ext),
  }));
  const file = 'file:///picked/spider.jar';
  setCspJvmModuleLoader(() => ({
    inspectPlugin: async (location, expectedMd5) => {
      assert.equal(location,file);
      assert.equal(expectedMd5,md5);
      return JSON.stringify({ format:'DEX', size:1000, sha256:digest, classes:['com.github.catvod.spider.WexAppV7Guard'] });
    },
  }));
  await assert.rejects(inspectCspPlugin(localSites[0]), /本地文件/);
  const inspected = await inspectCspPlugin(localSites[0],file);
  const otherJar = { ...localSites[0], id:20, raw_json:JSON.stringify({jar:'./jar/other.jpg;md5;' + md5}) };
  const localBindings = matchingBindings(localSites[0],[...localSites,otherJar],inspected).map(value => JSON.parse(value));
  assert.deepEqual(localBindings.map(binding => JSON.parse(binding.config).config), ['AppV7Dsx', 'AppV7Fz', 'AppV7Zjdr', 'AppV7Xyz', 'AppV7Mtq', 'AppV7Xhr']);
  assert.equal(pluginTarget({...localSites[0],raw_json:'{"jar":"./jar/plugin.jpg;md5;invalid"}'}),undefined);
  for (const reply of ['{', JSON.stringify({ ...inspected, size: 0 }), JSON.stringify({ ...inspected, classes: [null] })]) {
    setCspJvmModuleLoader(() => ({ inspectPlugin: async () => reply }));
    await assert.rejects(inspectCspPlugin(localSites[0], file), /无效的插件检查结果/);
  }

  pins.clear();
  invoked=0;
  inspectCount=0;
  setCspJvmModuleLoader(()=>fullModule);
  assert.equal(cspAdapter.getCapabilities(source).catalog.status,'pending');
  assert.match(cspAdapter.getCapabilities(source).catalog.reason,/手动信任/);
  assert.equal((await prepareCspPlugins([source])).skipped,1);
  assert.equal(inspectCount,0);
  const autoSource = {...source,raw_json: JSON.stringify({...JSON.parse(source.raw_json),jar:'../plugins/catalog.dex;md5;'+md5})};
  assert.equal(cspAdapter.getCapabilities(autoSource).catalog.status,'supported');
  const automaticCatalog=await cspAdapter.getCatalog(autoSource,{categoryId:'test',page:1,filters:{}});
  assert.equal(automaticCatalog.items[0].id,'fixture');
  assert.equal(inspectCount,1);
  assert.equal(invoked,1);

  pins.clear();
  invoked=0;
  inspectCount=0;
  const prepared=await prepareCspPlugins([autoSource,{...autoSource,id:2}]);
  assert.deepEqual({enabled:prepared.enabled,skipped:prepared.skipped,failed:prepared.failed.length},{enabled:2,skipped:0,failed:0});
  assert.equal(inspectCount,1);
  assert.equal(invoked,0);
  assert.equal(pluginState(autoSource).origin,'device');
  assert.equal(pluginState({...autoSource,id:2}).origin,'device');
  assert.equal(cspPreparationState(autoSource).phase,'ready');
  pins.clear();
  inspectCount=0;
  const missing = {...autoSource,id:3,api:'csp_MissingFixture'};
  const mixed = await prepareCspPlugins([missing,autoSource,{...autoSource,id:2}]);
  assert.equal(inspectCount,1);
  assert.equal(mixed.enabled,2);
  assert.deepEqual(mixed.failed.map(failure=>failure.sourceId),[3]);
  assert.equal(pluginState(autoSource).origin,'device');
  assert.equal(pluginState(missing),undefined);
  assert.equal(cspPreparationState(missing).phase,'failed');
  assert.match(cspAdapter.getCapabilities(missing).catalog.reason,/缺少此片源入口/);
  const cooled=await prepareCspPlugins([missing]);
  assert.equal(cooled.failed.length,1);
  assert.equal(inspectCount,1);
  console.log('Bundled JVM CSP routing and CatVod response mapping passed.');
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { Module._load = load; });
