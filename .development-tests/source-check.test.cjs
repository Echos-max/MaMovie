const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }
).outputText, filename);

const runtime = {};
const inspected = [];
const oldLoad = Module._load;
Module._load = function(request,...rest) {
  if(request === './source-adapter-runtime') return runtime;
  if(request === './source-capabilities') return { getSourceRuntimeInfo(source) {
    inspected.push(source);
    const status = source.api_kind === 'csp-plugin' ? 'pending' : 'supported';
    return { capabilities: Object.fromEntries(['catalog','detail','search','playback'].map(key => [key, {status}])) };
  } };
  return oldLoad.call(this, request,...rest);
};
const {checkSource, describeCheckError} = require('../src/services/source-check.ts');
const {sourceOperation} = require('../src/services/source-operation.ts');
const {checkSubscriptionBeforeImport} = require('../src/services/subscription-preflight.ts');
Module._load = oldLoad;

async function main() {
  const entry = {subscriptionEnabled: true, source: {id:3,enabled:1,filterable:1},
    capabilities:Object.fromEntries(['catalog','detail','search','playback'].map(k=>[k,{status:'supported'}]))};
  const item = {id:'7',sourceId:3,title:'测试长剧'};
  const calls = [], steps = [];
  const controls = {active:()=>true,report:r=>steps.push(r)};
  const a1={name:'第1集',lineId:'a',url:'token-1'}, a2={name:'第2集',lineId:'a',url:'token-2'};
  const b1={name:'第1集',lineId:'b',url:'token-3'};
  Object.assign(runtime, {
    getSourceCategories: async()=>[{id:'movies',name:'电影'},{id:'series',name:'电视剧'}],
    getSourceFilters: async(_,id)=>{calls.push(id);return [{}];},
    getSourceCatalog: async(_,q)=>{calls.push(q.categoryId);return {items:[item]};},
    getSourceMovieDetail: async(_,s)=>({title:s.title,episodes:[a1,b1,a2]}),
    getSourcePlayback: async(_,episode)=>{calls.push(episode);return {url:'https://example.test/media.m3u8?private=value'}},
    searchSourceMovies: async(_,q)=>{calls.push(q.keyword);return {items:[item]};},
  });
  assert.equal((await checkSource({...entry,subscriptionEnabled:false},controls)).status,'skipped');
  assert.equal((await checkSource({...entry,source:{enabled:0}},controls)).status,'skipped');
  assert.equal(steps.length,0);
  const verified=await checkSource(entry,controls);
  assert.deepEqual(calls,['series','series','测试长剧',a2]);
  assert.equal(verified.status,'media');
  assert.equal(verified.sample,item);
  assert.equal(JSON.stringify(verified).includes('private'),false);
  assert.equal(steps[0].details.length,0);
  assert(verified.details.some(value=>value.includes('第2集 · HLS')));
  const b2 = {name:'EP02', lineId:'b', url:'private-episode-id'};
  runtime.getSourceMovieDetail = async (_, movie) => ({title:movie.title, episodes:[a1,a2,b1,b2]});
  runtime.getSourcePlayback = async (_, episode) => {
    if (episode === a2) throw new Error('fetch failed: HTTP 500 https://example.test/?token=SECRET');
    assert.equal(episode,b2);
    return {url:'https://example.test/alternate.m3u8'};
  };
  const alternate = await checkSource(entry,controls);
  assert.equal(alternate.status,'media');
  assert(alternate.details.some(value=>value.includes('接口返回 HTTP 500')));
  assert(alternate.details.some(value=>value.includes('EP02 · HLS')));
  assert.doesNotMatch(JSON.stringify(alternate),/SECRET|private-episode-id/);
  runtime.getSourceMovieDetail = async (_, movie) => ({title:movie.title, episodes:[a1,b1,a2]});
  runtime.getSourcePlayback = async () => ({url:'https://example.test/media.m3u8'});
  const makeSite = (siteKey, apiKind, api) => ({
    siteKey, name: siteKey, apiKind, api, searchable: true, quickSearch: false, filterable: true, raw: {}, ext: null,
  });
  const config = {name: '待导入', configOriginUrl: 'https://box.example.test/sub.json', sites: [
    makeSite('http-site', 'http-api', 'https://feed.example.test/vod'),
    makeSite('csp-site', 'csp-plugin', 'csp_Example'),
  ]};
  const outcomes = new Map();
  await checkSubscriptionBeforeImport(config, () => true, (index, result) => outcomes.set(index, result));
  assert.equal(outcomes.get(0).status, 'media');
  assert.equal(outcomes.get(1).status, 'skipped');
  assert.equal(inspected[0].subscription_config_origin_url, config.configOriginUrl);
  assert.equal(inspected[1].csp_route, 'builtin');
  assert(inspected.every(source => source.id < 0));
  assert.notEqual(inspected[0].id, inspected[1].id);
  await checkSubscriptionBeforeImport(config, () => false, () => assert.fail('Unexpected preflight result after dismissal'));
  runtime.getSourcePlayback=async()=>({kind:'web-page',url:'https://example.test/watch'});
  runtime.searchSourceMovies=async()=>{throw new Error('HTTP 401 https://example.test/watch?token=SECRET')};
  const web=await checkSource(entry,controls);
  assert.equal(web.status,'web');
  assert(!JSON.stringify(web).includes('SECRET'));
  runtime.getSourcePlayback=async()=>({url:'file:///test.mp4'});
  const malformed=await checkSource(entry,controls);
  assert.equal(malformed.status,'incomplete');
  assert(malformed.details.includes('搜索本次未返回'));
  let receivedAbort = false;
  runtime.getSourcePlayback=async(source, _episode, options)=>new Promise((_,reject)=>{
    assert.equal(options.allowWebPage,true);
    sourceOperation(source).signal.addEventListener('abort',()=>{receivedAbort=true;reject(new Error('cancelled'));},{once:true});
  });
  const timeout=await checkSource(entry,{...controls,timeoutMs:10});
  assert.equal(timeout.status,'incomplete');
  assert.match(timeout.summary,/超时/);
  assert.equal(receivedAbort,true);
  let keep=true;
  runtime.getSourceCatalog=async()=>{keep=false;return {items:[item]}};
  runtime.getSourceMovieDetail=async()=>{throw new Error('unexpected after cancel')};
  assert.equal((await checkSource(entry,{...controls,active:()=>keep})).status,'skipped');
  runtime.getSourceCatalog=async()=>{throw new Error('secret token=SECRET')};
  const failed=await checkSource(entry,controls);
  assert.equal(failed.stage,'列表');
  assert(!JSON.stringify(failed).includes('SECRET'));
  assert.equal(describeCheckError(new Error('HTTP 503 https://example.test/?secret=private')),'接口返回 HTTP 503');
  assert.equal(describeCheckError(new Error('java.lang.UnsatisfiedLinkError: arbitrary secret')),'需要 Android 原生库');
  assert.equal(describeCheckError(new Error("Expected URL scheme 'http' or 'https' for null/a-token")),'插件缺少服务地址配置');
  const { readBoundedSourceText } = require('../src/services/source-response.ts');
  const { fetchText } = require('../src/services/source-adapters/rule-request.ts');
  const { withSourceOperation } = require('../src/services/source-operation.ts');
  await assert.rejects(readBoundedSourceText(new Response('123456789'), 8, 'oversize'), /oversize/);
  await assert.rejects(readBoundedSourceText({headers:new Headers(),text:async()=>String.fromCharCode(0x4e2d).repeat(3)},8,'oversize'), /oversize/);
  const originalFetch = global.fetch;
  const controller = new AbortController();
  let requestCancelled = false;
  global.fetch = async (_,options)=>new Promise((_,reject)=>options.signal.addEventListener('abort',()=>{
    requestCancelled=true;reject(new Error('cancelled'));
  },{once:true}));
  try {
    const pending=fetchText('https://example.test/rule',{},undefined,withSourceOperation(entry.source,{signal:controller.signal}));
    controller.abort();
    await assert.rejects(pending);
    assert.equal(requestCancelled,true);
  } finally {global.fetch=originalFetch;}
  console.log('片源检测通过，覆盖分集、网页区分、停用、取消、超时和错误脱敏。');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
