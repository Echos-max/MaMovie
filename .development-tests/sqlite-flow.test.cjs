const { DatabaseSync } = require('node:sqlite');
const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText, filename);
const sql = new DatabaseSync(':memory:');
sql.exec(`CREATE TABLE watch_history (
  id INTEGER PRIMARY KEY, source_id INTEGER, movie_id TEXT, movie_title TEXT,
  poster_url TEXT, year TEXT, episode_id TEXT, episode_name TEXT, line_id TEXT,
  line_name TEXT, current_time REAL, duration REAL, completed INTEGER, updated_at TEXT,
  UNIQUE(source_id,movie_id,episode_id));
  INSERT INTO watch_history VALUES(1,1,'A','旧记录',NULL,NULL,'1','上',NULL,NULL,22,100,0,'2025-01-01');`);
const bridge = {
  execAsync: async statement => sql.exec(statement),
  runAsync: async (statement, ...args) => { const r = sql.prepare(statement).run(...args); return {changes:r.changes,lastInsertRowId:r.lastInsertRowid}; },
  getFirstAsync: async (statement, ...args) => sql.prepare(statement).get(...args) ?? null,
  getAllAsync: async (statement, ...args) => sql.prepare(statement).all(...args),
  async withTransactionAsync(action) {
    sql.exec('BEGIN');
    try { await action(); sql.exec('COMMIT'); }
    catch (error) { sql.exec('ROLLBACK'); throw error; }
  },
};
const load = Module._load;
Module._load = function (name,...rest) {
  if (name === 'expo-sqlite') return {openDatabaseAsync:async () => bridge};
  if (name === 'expo-file-system') return {
    Paths: { cache: 'file:///cache/' },
    Directory: class {
      constructor(dir, ...segments) { this.uri = (dir.uri ?? dir) + segments.map(segment => encodeURIComponent(segment) + '/').join(''); }
      create() {}
    },
    File: class {
      constructor(dir, name) { this.uri = (dir.uri ?? dir) + encodeURIComponent(name); }
      get exists() { return stagedArchive.has(this.uri); }
      create() { stagedArchive.set(this.uri, Buffer.alloc(0)); }
      write(bytes) { stagedArchive.set(this.uri, Buffer.from(bytes)); }
      delete() { stagedArchive.delete(this.uri); }
    },
  };
  return load.call(this, name,...rest);
};
const stagedArchive = new Map();
let config = {name:'提供者', sites:[{key:'site',api:'./vod',name:'源',type:1}],
  parses:[{name:'JSON',type:1,url:'../parse?url=',ext:{flag:['line-a']}}],
  ads:['bad-cdn.example.test'], rules:[{hosts:['media.example.test'],regex:['/initial/stream']}]};
let calls = 0;
global.fetch = async () => {
  calls++;
  return {ok:true,url:'https://example.test/a/final.json',headers:new Headers(),
    arrayBuffer:async () => Buffer.from(Buffer.from(JSON.stringify(config)).toString('base64'))};
};
const db = require('../src/services/database.ts');
const subs = require('../src/services/subscriptions.ts');
const refresh = require('../src/services/subscription-refresh.ts');
const { sourceParseServices, sourcePlaybackSettings } = require('../src/services/source-adapters/parse-services.ts');
const { effectiveScriptSource, readScriptOverride, validateScriptExtension } = require('../src/services/script-extension-config.ts');
const {adjacentEpisode,findEpisode} = require('../src/services/episode-navigation.ts');
const {makeSubscriptionShareLink, readSubscriptionShareLink, subscriptionImportRoute} = require('../src/services/subscription-url.ts');
const { readSourceVerifications, saveSourceVerification } = require('../src/services/source-verification.ts');
async function main() {
  const input = {name:'我的订阅', url:'https://example.test/test#one'};
  const sub = await subs.addSubscription(input);
  await assert.rejects(subs.addSubscription({...input,url:'https://example.test/test#two'}),/已经/);
  const [site] = await subs.listMovieSources();
  const checksEntry = {
    source: site, runtime: { adapterId: 'tvbox-http' },
    capabilities: Object.fromEntries(['catalog', 'detail', 'search', 'playback'].map(key => [key, { status: 'supported' }])),
  };
  const checksAt = '2026-12-31T01:00:00.000Z';
  await saveSourceVerification(checksEntry, {
    status: 'media', stage: '地址', summary: '已解析地址，待试播', details: ['分类 2 个'],
    sample: { detailUrl: 'https://example.test/detail?token=fixture' },
  }, checksAt);
  const checks = await readSourceVerifications([checksEntry]);
  assert.equal(checks[site.id].checkedAt, checksAt);
  assert.equal(checks[site.id].sample, undefined);
  assert.deepEqual(await readSourceVerifications([{ ...checksEntry, source: { ...site, script_override_revision: 999 } }]), {});
  assert.deepEqual(await readSourceVerifications([{ ...checksEntry, source: { ...site, search_enabled: 0 } }]), {});
  assert.deepEqual(await readSourceVerifications([{ ...checksEntry, source: { ...site, enabled: 0 } }]), {});
  assert.equal(site.api,'https://example.test/a/vod');
  assert.deepEqual(sourceParseServices(site), [{name:'JSON',type:1,url:'https://example.test/parse?url=',flags:['line-a'],headers:{}}]);
  assert.deepEqual(sourcePlaybackSettings(site).adHosts, ['bad-cdn.example.test']);
  assert.deepEqual(sourcePlaybackSettings(site).rules[0].include, ['/initial/stream']);
  assert.equal(await refresh.readSubscriptionRefreshMode(), 'off');
  assert.equal(refresh.isSubscriptionRefreshDue(sub, 'launch', false, new Date()), false);
  assert.equal(refresh.isSubscriptionRefreshDue(sub, 'launch', true, new Date()), true);
  assert.equal(refresh.isSubscriptionRefreshDue({...sub, enabled:0}, 'launch', true, new Date()), false);
  assert.equal(refresh.isSubscriptionRefreshDue({...sub,last_synced_at:new Date(2027,0,1,23,55).toISOString()},
    'daily', false, new Date(2027,0,2,0,5)), true);
  await subs.saveSubscriptionRefreshMode('weekly');
  assert.equal(await refresh.readSubscriptionRefreshMode(), 'weekly');
  assert.equal((await db.getContinueWatching())[0].current_time,22);
  await subs.setMovieSourceName(site.id, '自定义');
  await subs.setMovieSourceOrganization(site.id, '周末片库', true, false);
  config.ads = ['new-cdn.example.test'];
  config.rules[0].regex = ['/refreshed/stream'];
  await Promise.all([subs.refreshSubscription(sub.id),subs.refreshSubscription(sub.id)]);
  assert.equal(calls,2);
  assert.equal((await subs.listSubscriptions())[0].name,'我的订阅');
  const [refreshedSource] = await subs.listMovieSources();
  assert.equal(refreshedSource.name,'自定义');
  assert.equal(refreshedSource.custom_group,'周末片库');
  assert.equal(refreshedSource.pinned,1);
  assert.equal(refreshedSource.search_enabled,0);
  assert.deepEqual(sourcePlaybackSettings(refreshedSource).adHosts, ['new-cdn.example.test']);
  assert.deepEqual(sourcePlaybackSettings(refreshedSource).rules[0].include, ['/refreshed/stream']);
  const progress = {sourceId:site.id,movieId:'A',movieTitle:'测试',episodeId:'1',episodeName:'上',
    lineId:'second',currentTime:33,duration:100, detailUrl:'https://example.test/detail'};
  await db.saveWatchProgress(progress);
  const edge = {...progress,movieId:'edge',currentTime:20,duration:100,posterUrl:'https://example.test/cover.png',year:'2026'};
  await db.saveWatchProgress(edge);
  await db.saveWatchProgress({...edge,currentTime:NaN});
  let edgeRecord = await db.readWatchProgress(site.id,'edge');
  assert.equal(edgeRecord.current_time,20);
  await db.saveWatchProgress({...edge,currentTime:160,posterUrl:null,year:null});
  edgeRecord = await db.readWatchProgress(site.id,'edge');
  assert.equal(edgeRecord.current_time,100);
  assert.equal(edgeRecord.completed,1);
  assert.equal(edgeRecord.poster_url,edge.posterUrl);
  assert.equal(edgeRecord.year,edge.year);
  assert.ok(Array.isArray(await db.getContinueWatching(NaN)));
  await db.removeWatchHistory(edgeRecord.id);
  assert.deepEqual(await db.readSkipTimes(site.id,'A'), {intro:0,outro:0});
  await db.saveSkipTimes(site.id,'A',{intro:55.8,outro:87});
  assert.deepEqual(await db.readSkipTimes(site.id,'A'), {intro:56,outro:87});
  assert.deepEqual(await db.readSkipTimes(site.id,'B'), {intro:0,outro:0});
  const player = await db.readPlayerOptions();
  await db.savePlayerOptions({...player,rate:1.75,autoNext:false,danmakuRows:99});
  assert.deepEqual(await db.readPlayerOptions(), {...player,rate:1.75,autoNext:false,danmakuRows:10});
  assert.equal((await db.readWatchProgress(site.id,'A','1','')).current_time,22);
  assert.equal((await db.readWatchProgress(site.id,'A','1','second')).current_time,33);
  await subs.setSubscriptionEnabled(sub.id,false);
  assert.equal((await db.getContinueWatching()).length,0);
  await subs.setSubscriptionEnabled(sub.id,true);
  assert.equal((await db.getContinueWatching())[0].detail_url,progress.detailUrl);
  await subs.setMovieSourceEnabled(site.id,false);
  assert.equal((await db.getContinueWatching()).length,0);
  assert.equal((await db.readWatchProgress(site.id,'A','1','second')).current_time,33);
  await subs.setMovieSourceEnabled(site.id,true);
  await db.saveWatchProgress({...progress, currentTime:96});
  assert.equal((await db.getContinueWatching()).length,0);
  config = {sites:[]};
  await assert.rejects(subs.refreshSubscription(sub.id));
  const [unchanged] = await subs.listMovieSources();
  assert.equal(unchanged.id,site.id);
  assert.deepEqual(sourceParseServices(unchanged), sourceParseServices(site));
  assert.deepEqual(sourcePlaybackSettings(unchanged), sourcePlaybackSettings(refreshedSource));
  const localConfig = (sites, origin) => Buffer.from(JSON.stringify({
    name: '本地配置', configOriginUrl: origin, sites,
  }), 'utf8');
  const initialBytes = localConfig([{key:'local', name:'本地源', type:1, api:'./vod'}],
    'https://example.test/config/vod.json');
  const local = await subs.addLocalSubscription({name:'样本.json',bytes:initialBytes});
  assert.equal(subs.localSubscriptionFileName(local.url),'样本.json');
  assert.equal(local.config_origin_url,'https://example.test/config/vod.json');
  await assert.rejects(subs.addLocalSubscription({name:'样本.json',bytes:initialBytes}),/同名本地配置/);
  const [localSource] = await subs.listMovieSources(local.id);
  assert.equal(localSource.api,'https://example.test/config/vod');
  await subs.setMovieSourceName(localSource.id,'本地别名');
  await subs.setMovieSourceEnabled(localSource.id,false);
  const renamed = await subs.editSubscription({id:local.id,name:'本地别名订阅',url:local.url});
  assert.equal(renamed.name,'本地别名订阅');
  await assert.rejects(subs.replaceLocalSubscription(local.id,Buffer.from('{broken')), /UTF-8/);
  assert.equal((await subs.listMovieSources(local.id))[0].id,localSource.id);
  await subs.replaceLocalSubscription(local.id,localConfig([
    {key:'local',name:'替换源',type:1,api:'https://example.test/new'},
    {key:'new',name:'新增源',type:1,api:'https://example.test/new2'},
  ]));
  const [updated,added] = await subs.listMovieSources(local.id);
  assert.equal(updated.id,localSource.id);
  assert.equal(updated.enabled,0);
  assert.equal(updated.name,'本地别名');
  assert.equal(updated.api,'https://example.test/new');
  assert.equal(updated.subscription_config_origin_url,null);
  assert.equal(added.enabled,1);
  const networkCalls = calls;
  await assert.rejects(subs.refreshSubscription(local.id),/重新选择配置文件/);
  assert.equal(calls,networkCalls);
  config = {sites:[{key:'site',api:'./vod',type:1}]};
  const report = await subs.refreshAllSubscriptions();
  assert.equal(report.localSkipped,1);
  assert.equal(report.succeeded.length,1);
  assert.equal(calls,networkCalls+1);
  const override = { runtime:'javascript', url:'https://scripts.example.test/good.cjs',
    ext:{ query:'search' }, enabled:true };
  await subs.setMovieSourceScriptOverride(site.id, override);
  await subs.refreshSubscription(sub.id);
  const [overridden] = await subs.listMovieSources(sub.id);
  assert.equal(overridden.api,site.api);
  assert.equal(overridden.script_override_revision,1);
  assert.equal(effectiveScriptSource(overridden).api,override.url);
  assert.deepEqual(JSON.parse(effectiveScriptSource(overridden).ext_json),override.ext);
  await subs.setMovieSourceScriptOverride(site.id, {...override,enabled:false});
  assert.equal(effectiveScriptSource((await subs.listMovieSources(sub.id))[0]).api,site.api);
  await assert.rejects(subs.setMovieSourceScriptOverride(site.id, {...override,url:'https://user:secret@host.test/file.cjs'}), /账号密码/);
  await subs.setMovieSourceScriptOverride(site.id,null);
  assert.equal(readScriptOverride((await subs.listMovieSources(sub.id))[0]),undefined);

  const file = { name:'我的源.mjs',text:'export default { homeContent() { return {class: []}; } };' };
  const localScript = await subs.addLocalScriptSubscription(file);
  const [localExtension] = await subs.listMovieSources(localScript.id);
  assert.equal(effectiveScriptSource(localExtension).api_kind,'javascript');
  assert.equal(effectiveScriptSource(localExtension).local_script_text,file.text);
  assert.match(effectiveScriptSource(localExtension).api,/^https:\/\/local-spider\.invalid/);
  assert.equal(validateScriptExtension({runtime:'javascript',url:'https://example.test/scripts/',localFile:file}).url,
    'https://example.test/scripts/' + encodeURIComponent(file.name));
  const nativeFile = { name:'片库.py',text:'class Spider: pass' };
  await subs.replaceLocalScriptSubscription(localScript.id,nativeFile);
  const [replacedExtension] = await subs.listMovieSources(localScript.id);
  assert.equal(replacedExtension.id,localExtension.id);
  assert.equal(effectiveScriptSource(replacedExtension).api_kind,'python');
  assert.equal(effectiveScriptSource(replacedExtension).local_script_text,nativeFile.text);
  assert.equal((await subs.refreshAllSubscriptions()).localSkipped,2);
  const savedFetch = global.fetch;
  global.fetch = async url => {
    if (url.endsWith('/bad')) throw new Error('无法连接');
    const body = url.endsWith('/index') ? {urls:[{name:'子线路',url:'./child'}]}
      : {sites:[{key:'new',name:'新源',type:1,api:'./api'}]};
    return {ok:true,url,headers:new Headers(),arrayBuffer:async()=>Buffer.from(JSON.stringify(body))};
  };
  const depot = await subs.importDepotEntries(['index','one','bad','one'].map(key => ({url:'https://depot.test/' + key,name:key})));
  assert.equal(depot.added.length,1);
  assert.equal(depot.skipped,1);
  assert.equal(depot.failed.length,1);
  assert.deepEqual(depot.nested,[{name:'子线路',url:'https://depot.test/child'}]);
  assert.equal((await subs.listMovieSources(depot.added[0].id))[0].api,'https://depot.test/api');
  await subs.removeSubscription(depot.added[0].id);
  global.fetch = savedFetch;
  const declared = effectiveScriptSource({
    ...overridden, script_override_json:null, subscription_config_origin_url:'https://feed.test/config/base.json',
    raw_json:JSON.stringify({ headers:{Cookie:'fixture-only'}, script:{runtime:'drpy',url:'./drpy2.js',rule:'./rule.js'} }),
  });
  assert.equal(declared.api,'https://feed.test/config/drpy2.js');
  assert.equal(JSON.parse(declared.ext_json),'https://feed.test/config/rule.js');
  assert.deepEqual(JSON.parse(declared.raw_json),{});

  const packs = require('../src/services/adapter-packs.ts');
  const packSource = {...site, api:'csp_Test', api_kind:'csp-plugin', site_type:3, name:'源',
    raw_json:JSON.stringify({header:{Cookie:'private'}}), ext_json:'{"season":2}'};
  const definition = {schema:'marco-adapter-pack-v1', id:'first', name:'第一版', rules:[
    {id:'t', kind:'js', inlineScript:'let a = 1', matchApis:['csp_test']}
  ]};
  const pack = packs.parseAdapterPack(definition);
  assert.deepEqual(await packs.listAdapterPacks(),[]);
  await packs.installAdapterPack(pack);
  const routed = effectiveScriptSource(packSource);
  assert.equal(routed.api_kind,'javascript');
  assert.equal(routed.local_script_text,'let a = 1');
  assert.equal(routed.ext_json,packSource.ext_json);
  assert.doesNotMatch(routed.raw_json,/private/);
  await packs.installAdapterPack(packs.parseAdapterPack({...definition, id:'second', name:'第二版'}));
  assert.equal(effectiveScriptSource(packSource).adapter_pack_name,'第二版');
  await packs.updateAdapterPack(pack.id,'first');
  assert.equal(effectiveScriptSource(packSource).adapter_pack_name,'第一版');
  const localOverride = {runtime:'drpy',localFile:{name:'rule.js',text:'var rule = {}'}, url:''};
  const manual = effectiveScriptSource({...packSource, script_override_json:JSON.stringify({
    ...validateScriptExtension(localOverride), enabled:true})});
  assert.equal(manual.local_script_text,'var rule = {}');
  assert.equal(manual.api_kind,'drpy');
  await packs.updateAdapterPack('second','remove');
  await packs.updateAdapterPack(pack.id,'disable');
  await packs.installAdapterPack({...pack, name:'更新'});
  assert.equal((await packs.listAdapterPacks(true))[0].enabled,false);
  assert.equal(effectiveScriptSource(packSource),packSource);
  await packs.updateAdapterPack(pack.id,'enable');
  const bad = {...pack, rules:[{ ...pack.rules[0],inlineScript:'<html>404</html>' }]};
  await assert.rejects(packs.installAdapterPack(bad),/无效/);
  assert.equal((await packs.listAdapterPacks(true))[0].name,'更新');
  assert.equal(effectiveScriptSource(packSource).local_script_text,'let a = 1');
  await packs.updateAdapterPack(pack.id,'remove');
  assert.equal(effectiveScriptSource(packSource),packSource);
  const rulesPack = packs.parseAdapterPack({...definition,id:'rules',rules:[
    {id:'one',kind:'xyq',matchApis:['csp_Test'],rule:{'主页url':'https://series.example/','分类名称':'剧集','分类值':'2'}},
    {id:'two',kind:'xml',matchApis:['csp_Xml'],url:'https://feeds.example/vod.xml'},
    {id:'three',kind:'json',matchApis:['csp_Data'],url:'https://feeds.example/vod.json'},
  ]});
  await packs.installAdapterPack(rulesPack);
  const mapped = effectiveScriptSource(packSource);
  assert.equal(mapped.api,'csp_XYQHiker');
  assert.equal(mapped.csp_route,'builtin');
  assert.equal(JSON.parse(mapped.ext_json)['分类值'],'2');
  assert(!mapped.raw_json.includes('private'));
  assert.equal(effectiveScriptSource({...packSource,api:'csp_Xml'}).site_type,0);
  assert.equal(effectiveScriptSource({...packSource,api:'csp_Data'}).site_type,1);
  assert.throws(()=>validateScriptExtension({runtime:'maccms-html',url:'https://feed.example/v/secret?token=test'}));
  assert.throws(()=>validateScriptExtension({runtime:'xyq',url:'',ext:[]}));
  await packs.updateAdapterPack(rulesPack.id,'remove');
  const manualCatalog = await subs.addLocalSubscription({name:'网页扩展.json',bytes:localConfig([
    {key:'demo',api:'csp_Test',name:'演示',type:3,searchable:1,headers:{Cookie:'old'}},
  ], 'https://demo.example/sources/presets.json')});
  const [demo] = await subs.listMovieSources(manualCatalog.id);
  await subs.setMovieSourceScriptOverride(demo.id,{runtime:'json',url:'https://feed.example/vod/',enabled:true});
  await subs.replaceLocalSubscription(manualCatalog.id,localConfig([
    {key:'demo',api:'csp_Test',name:'新名称',type:3,searchable:1},
  ], 'https://demo.example/subscriptions/new.json'));
  const [updatedDemo] = await subs.listMovieSources(manualCatalog.id);
  assert.equal(updatedDemo.id,demo.id);
  assert.equal(effectiveScriptSource(updatedDemo).api,'https://feed.example/vod/');
  assert.equal(effectiveScriptSource(updatedDemo).raw_json,'{}');
  await subs.setMovieSourceScriptOverride(demo.id,{runtime:'t4',t4Mode:'legacy',url:'https://feed.example/t4',enabled:true,ext:{lang:'中文'}});
  const t4Override=(await subs.listMovieSources(manualCatalog.id))[0];
  const originalT4={...t4Override,site_type:4,api_kind:'http-api',api:'https://feed.example/t4',
    raw_json:JSON.stringify({headers:{Authorization:'demo'}})};
  assert.equal(readScriptOverride(t4Override).t4Mode,'legacy');
  assert.equal(JSON.parse(effectiveScriptSource(originalT4).raw_json).headers.Authorization,'demo');
  const manualT4=effectiveScriptSource({...originalT4,api:'https://another.example/t4'});
  assert.equal(JSON.parse(manualT4.raw_json).t4Mode,'legacy');
  assert.equal(JSON.parse(manualT4.raw_json).headers,undefined);
  assert.deepEqual(JSON.parse(manualT4.ext_json),{lang:'中文'});
  await subs.setMovieSourceScriptOverride(demo.id,{runtime:'gateway',url:'',enabled:true});
  assert.equal(effectiveScriptSource((await subs.listMovieSources(manualCatalog.id))[0]).csp_route,'gateway');
  await subs.setMovieSourceScriptOverride(demo.id,{runtime:'xpath',url:'',enabled:true,ext:{homeUrl:'https://demo.example/'}});

  const episodes = [{lineId:'a',id:'1',name:'上'},{lineId:'b',id:'1',name:'上'},{lineId:'b',id:'2',name:'下'}];
  assert.equal(findEpisode(episodes,'1','上','b'),episodes[1]);
  assert.equal(adjacentEpisode(episodes,episodes[1],-1),undefined);
  assert.equal(adjacentEpisode(episodes,episodes[1],1),episodes[2]);
  assert.equal(adjacentEpisode(episodes,episodes[2],-1),episodes[1]);
  for (let i=0;i<14;i++) await db.rememberSearch('keyword-' + i);
  await db.rememberSearch('  KEYWORD-4  ');
  await db.rememberSearch('https://example.test/?key=private');
  const bundle = Buffer.from('UEsDBBQAAAAIABZQIV48C4S2jAAAAB0BAAAPAAAAYm94L2NvbmZpZy5qc29uhY7LCgIxDEV/JWRd2oW46az0N0SGecShFTWYLiyl/y7t4FAEMavkcnK4CYXdTE+0gNp4M2jPS3eb993wZ1ABigskaOGU8EqxOGo8sCv7JNwfyh0iE1rYZQUbOH6Bx1+gl4bURkrFGn1gBUivgBYSTo/7xS0FDCQBc+vh2Hg49rXp+li1o16JrcM5vwFQSwMEFAAAAAgAFlAhXpxd/NUJAAAABwAAAAsAAABib3gvai9hLmpwZ0ssSs7ILEsFAFBLAwQUAAAACAAWUCFeQWExlxUAAAATAAAACgAAAGJveC9zL2EuanPLzU8pzUnVS60oyC8qKVawVaiuBQBQSwMEFAAAAAgAFlAhXr/egdgUAAAAEgAAAAoAAABib3gvcy9iLnB5S85JLC5WCC7ITEktslIoSCwuBgBQSwECFAAUAAAACAAWUCFePAuEtowAAAAdAQAADwAAAAAAAAAAAAAAgAEAAAAAYm94L2NvbmZpZy5qc29uUEsBAhQAFAAAAAgAFlAhXpxd/NUJAAAABwAAAAsAAAAAAAAAAAAAAIABuQAAAGJveC9qL2EuanBnUEsBAhQAFAAAAAgAFlAhXkFhMZcVAAAAEwAAAAoAAAAAAAAAAAAAAIAB6wAAAGJveC9zL2EuanNQSwECFAAUAAAACAAWUCFev96B2BQAAAASAAAACgAAAAAAAAAAAAAAgAEoAQAAYm94L3MvYi5weVBLBQYAAAAABAAEAOYAAABkAQAAAAA=', 'base64');
  const importedZip = await subs.addLocalSubscription({ name: 'spiders.zip', bytes: bundle });
  const { pluginTarget, pluginState, prepareCspPlugins, setCspJvmModuleLoader } = require('../src/services/source-adapters/csp-jvm-plugins.ts');
  const [a,b,js,py] = await subs.listMovieSources(importedZip.id);
  assert.ok(pluginTarget(a).packageArchiveId);
  assert.equal(pluginTarget(a).packageArchiveId, pluginTarget(b).packageArchiveId);
  assert.equal(pluginTarget(a).md5, 'a'.repeat(32));
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_archives').get().n, 1);
  assert.equal(effectiveScriptSource(js).local_script_text, 'module.exports = {}');
  assert.equal(effectiveScriptSource(py).local_script_text, 'class Spider: pass');
  const { zipScriptFiles } = require('../src/services/source-adapters/zip-script-modules.ts');
  assert.equal((await zipScriptFiles(effectiveScriptSource(js)))['box/s/b.py'], 'class Spider: pass');
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_script_bundles').get().n, 1);
  assert.deepEqual(JSON.parse(effectiveScriptSource(js).ext_json), {config:'test'});
  let inspections = 0;
  setCspJvmModuleLoader(() => ({
    trustedPluginFingerprint: () => '',
    invokeTrustedPlugin: async () => assert.fail('Preparation should never execute a plugin'),
    async inspectPlugin(uri, md5) {
      inspections++;
      assert.equal(stagedArchive.get(uri)?.toString(), 'archive');
      assert.equal(md5, 'a'.repeat(32));
      return JSON.stringify({ format:'JAR', size:7, sha256:'b'.repeat(64),
        classes:['com.github.catvod.spider.A', 'com.github.catvod.spider.B'] });
    },
    async enableTrustedPlugin(hash, bindings) {
      assert.equal(hash, 'b'.repeat(64));
      assert.deepEqual(bindings.map(value => JSON.parse(value).sourceId), [a.id,b.id]);
    },
  }));
  assert.deepEqual(await prepareCspPlugins([a,b]), {enabled:2,skipped:0,failed:[]});
  assert.equal(inspections,1);
  assert.equal(stagedArchive.size,0);
  setCspJvmModuleLoader(() => null);
  await subs.replaceLocalSubscription(importedZip.id, bundle);
  await assert.rejects(zipScriptFiles(effectiveScriptSource(js)), /已被替换/);
  const [nextA] = await subs.listMovieSources(importedZip.id);
  assert.equal(nextA.id, a.id);
  assert.notEqual(pluginTarget(nextA).binding, pluginTarget(a).binding);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_archives').get().n, 1);
  await subs.removeSubscription(importedZip.id);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_archives').get().n, 0);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_script_bundles').get().n, 0);

  const jvmExtBundle = Buffer.from('UEsDBBQAAAAIAC5gIV7B4NYWlQAAAD4BAAALAAAAY29uZmlnLmpzb26ljsEKwjAQRH8l7LkkB2+5680vEJG0Xe3WmizZLaSU/ruEguBVj8ObecwKwtRjBm9gUGXxzmEJL57QKoo6nuYHRTuGDI0BIUUBby4rPHGpIyxaQWCqqRO+HYueqOicsQJdGMGbQ7NXvQHrsKhLrJSi2FFShK0xH2FLMeTlJ2cfNNiWvn0cdPj/4Q7Pqa9VuNOEsF23N1BLAwQUAAAACAAuYCFet2Ba3UoAAABPAAAAEAAAAGV4dC9vcHRpb25zLmpzb24FwcEKgDAIANBfCc9D7/uV6GBMytjcmAZB9O+994LauMMhr4BUOBh3NUiAZOIhhVqfgpd3g7TAGTE8E8nDbVTBEA/qUw81rrB9P1BLAwQUAAAACAAuYCFe0g6ZexwAAAAaAAAAFAAAAGV4dC9uZXN0ZWQvbW9yZS5qc29uq1YqSs1JLMksS1WyUtLT009JLEnUS8rMU6oFAFBLAwQUAAAACAAuYCFe3/qmSQgAAAAGAAAADAAAAGV4dC9kYXRhLmJpbmP4/4+RlwsAUEsBAhQAFAAAAAgALmAhXsHg1haVAAAAPgEAAAsAAAAAAAAAAAAAAIABAAAAAGNvbmZpZy5qc29uUEsBAhQAFAAAAAgALmAhXrdgWt1KAAAATwAAABAAAAAAAAAAAAAAAIABvgAAAGV4dC9vcHRpb25zLmpzb25QSwECFAAUAAAACAAuYCFe0g6ZexwAAAAaAAAAFAAAAAAAAAAAAAAAgAE2AQAAZXh0L25lc3RlZC9tb3JlLmpzb25QSwECFAAUAAAACAAuYCFe3/qmSQgAAAAGAAAADAAAAAAAAAAAAAAAgAGEAQAAZXh0L2RhdGEuYmluUEsFBgAAAAAEAAQA8wAAALYBAAAAAA==', 'base64');
  const zipExt = await subs.addLocalSubscription({ name:'plugin-ext.zip', bytes:jvmExtBundle });
  const [inlineExt, binaryExt, fileExt] = await subs.listMovieSources(zipExt.id);
  const { resolveZipExtConfig } = require('../src/services/source-adapters/zip-ext.ts');
  const { prepareJvmZipExt } = require('../src/services/source-adapters/jvm-zip-ext.ts');
  const inlineTarget = pluginTarget(inlineExt);
  assert.equal(Object.keys(inlineTarget.extFiles).length, 3);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_archives').get().n, 3);
  const [files,cached] = await Promise.all([
    prepareJvmZipExt(inlineExt, inlineTarget.extFiles),
    prepareJvmZipExt(inlineExt, inlineTarget.extFiles),
  ]);
  assert.deepEqual(cached, files);
  const options = JSON.parse(resolveZipExtConfig(inlineTarget.config, files));
  const [binaryUrl, nestedUrl] = options.inputs;
  assert.deepEqual(stagedArchive.get(binaryUrl), Buffer.from([0,255,254,1,13,10]));
  assert.equal(JSON.parse(stagedArchive.get(nestedUrl)).relative, binaryUrl);
  assert.equal(options.inputs[2], 'https://example.test/original');
  const args = ['home', '', '', false, {}, []];
  const native = {
    trustedPluginFingerprint: binding => binding === inlineTarget.binding ? 'a'.repeat(64) : '',
    async invokeTrustedPlugin(binding, operation) {
      assert.equal(binding, inlineTarget.binding);
      assert.equal(operation, 'home');
      assert.deepEqual(stagedArchive.get(binaryUrl), Buffer.from([0,255,254,1,13,10]));
      return '{}';
    },
  };
  setCspJvmModuleLoader(() => native);
  assert.equal(pluginState(inlineExt), undefined);
  setCspJvmModuleLoader(() => ({ ...native, supportsZipExtFiles: () => true }));
  assert.equal(await pluginState(inlineExt).invoke(...args), '{}');
  setCspJvmModuleLoader(() => null);
  const binaryTarget = pluginTarget(binaryExt);
  assert.equal(resolveZipExtConfig(binaryTarget.config, await prepareJvmZipExt(binaryExt, binaryTarget.extFiles)).endsWith('/ext/data.bin'), true);
  const fileTarget = pluginTarget(fileExt);
  assert.equal(resolveZipExtConfig(fileTarget.config, await prepareJvmZipExt(fileExt, fileTarget.extFiles)).endsWith('/ext/options.json'), true);
  await subs.replaceLocalSubscription(zipExt.id, jvmExtBundle);
  await assert.rejects(prepareJvmZipExt(inlineExt, inlineTarget.extFiles), /已被替换/);
  const [updatedExt] = await subs.listMovieSources(zipExt.id);
  assert.notEqual(pluginTarget(updatedExt).binding, inlineTarget.binding);
  await subs.removeSubscription(zipExt.id);
  assert.equal(sql.prepare('SELECT COUNT(*) AS n FROM subscription_archives').get().n, 0);

  delete require.cache[require.resolve('../src/services/database.ts')];
  const reopened = require('../src/services/database.ts');
  const afterRestart=await (await reopened.getDatabase()).getFirstAsync('SELECT * FROM movie_sources WHERE id=?',demo.id);
  assert.equal(effectiveScriptSource(afterRestart).api,'csp_XPath');
  assert.equal(JSON.parse(effectiveScriptSource(afterRestart).ext_json).homeUrl,'https://demo.example/');
  assert.equal((await reopened.readWatchProgress(site.id,'A','1','second')).completed,1);
  const recent = await reopened.listRecentSearches();
  assert.equal(recent.length,12);
  assert.equal(recent[0],'KEYWORD-4');
  assert(!recent.includes('keyword-4'));
  await reopened.removeSearch('keyword-4');
  assert.equal((await reopened.listRecentSearches()).length,11);
  await reopened.removeSearch();
  assert.deepEqual(await reopened.listRecentSearches(),[]);
  await reopened.saveWatchProgress({...progress,movieId:'B',movieTitle:'Test 100%_title'});
  const firstPage = await reopened.listWatchHistory('all','',0,1);
  const secondPage = await reopened.listWatchHistory('all','',1,1);
  assert.equal(firstPage.hasMore,true);
  assert.notEqual(firstPage.items[0].id,secondPage.items[0].id);
  assert.equal((await reopened.listWatchHistory('all','%_')).items.length,1);
  assert.equal((await reopened.listWatchHistory('completed','test 100')).items.length,0);
  const watching = (await reopened.listWatchHistory('watching','test 100')).items[0];
  assert.equal(watching.movie_id,'B');
  assert.equal(watching.available,1);
  await reopened.removeWatchHistory(watching.id);
  assert.equal((await reopened.listWatchHistory('all','test 100')).items.length,0);
  assert.equal((await reopened.listWatchHistory('completed')).items.length,1);
  await reopened.clearWatchHistory();
  assert.equal((await reopened.listWatchHistory('all')).items.length,0);
  assert((await subs.listSubscriptions()).length>0);
  const url = 'https://example.test/review.json?include=1&sort=2';
  const share = makeSubscriptionShareLink(url, '剧集 & 电影');
  assert.deepEqual(readSubscriptionShareLink(share), { url, name: '剧集 & 电影' });
  const route = new URL(subscriptionImportRoute(share), 'https://router.example.test');
  assert.equal(route.pathname, '/add-subscription');
  assert.equal(route.searchParams.get('importUrl'), url);
  assert.equal(route.searchParams.get('importName'), '剧集 & 电影');
  assert.equal(subscriptionImportRoute('/import' + new URL(share).search), route.pathname + route.search);
  assert.equal(readSubscriptionShareLink(share.replace('marcomovie:', 'yingxia:')).url, url);
  assert.equal(readSubscriptionShareLink(share + '&url=https://other.example.test'), null);
  assert.equal(readSubscriptionShareLink(share + '&type=subtitle'), null);
  assert.equal(readSubscriptionShareLink('marcomovie://import?url=file:///tmp/test'), null);
  assert.equal(readSubscriptionShareLink('marcomovie://import/other?url=' + encodeURIComponent(url)), null);
  const initialCount = (await subs.listSubscriptions()).length;
  const rejected = { name: '跳过预检', url: 'https://example.test/skip.json' };
  const reject = async (config, name) => {
    assert(config.sites.length > 0);
    assert.equal(name, rejected.name);
    assert.equal((await subs.listSubscriptions()).length, initialCount);
    return false;
  };
  await assert.rejects(subs.addSubscription(rejected, reject), subs.SubscriptionImportCancelled);
  assert.equal((await subs.listSubscriptions()).length, initialCount);
  const progressUpdates = [];
  const beforeReview = calls;
  const reviewed = await subs.importDepotEntries([rejected, { name: '确认预检', url }], value => progressUpdates.push(value),
    async (config, name) => {
      if (name === rejected.name) return reject(config, name);
      assert.equal((await subs.listSubscriptions()).length, initialCount);
      return true;
    });
  assert.equal(reviewed.cancelled, 1);
  assert.equal(reviewed.added.length, 1);
  assert.equal(reviewed.added[0].url, url);
  assert.deepEqual(progressUpdates, [1, 2]);
  assert.equal(calls - beforeReview, 2);
  console.log('SQLite 实库测试通过，覆盖迁移、重复订阅、刷新、改名、分线路进度和重新初始化。');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>sql.close());
