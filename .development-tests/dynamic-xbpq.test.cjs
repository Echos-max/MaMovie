const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename,'utf8'), {compilerOptions: {target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.CommonJS}}).outputText,filename);
let nativePresent=false;
const load=Module._load;
Module._load=function(name,...args){
  if(name==='expo') return {requireOptionalNativeModule:()=>nativePresent?{initialize:async()=>true}:null};
  if(name==='expo-file-system') return {Paths:{bundle:{uri:'file:///test.app'}}};
  if(name==='expo-sqlite')return {};
  return load.call(this,name,...args);
};
const { cspAdapter, setCspScriptRuntimeProbe }=require('../src/services/source-adapters/csp-adapter.ts');
const { parseCjysCategories }=require('../src/services/source-adapters/cjys-parser.ts');
const { isCPythonNativeAvailable, initializeCPython }=require('../modules/marco-cpython/src/index.ts');
const { isQuickJSNativeAvailable, createQuickJSNativeSession }=require('../modules/marco-quickjs/src/index.ts');
const rule={
  '主页url':'https://fixture.test/',
  '分类':'纪录片$docs#综艺$show#国产剧$cn#美剧$us#动画$anime',
  '分类url':'/catalog/{cateId}/{catePg}?area={area};;val',
  '搜索url':'/search?q={wd}&page={catePg}',
  '数组':'<article&&</article>',
  '标题':'title="&&"',
  '图片':'src="&&"',
  '链接':'href="&&"',
  '副标题':'<span>&&</span>',
  '播放数组':'<section&&</section>',
  '播放列表':'<a&&</a>',
  '播放链接':'href="&&"',
  '播放标题':'<b>&&</b>',
  '简介':'<summary>&&</summary>',
  filters:{docs:[{key:'area',name:'地区',value:[{n:'中国',v:'cn'}]}]},
};
const source={id:1,subscription_id:1,site_key:'xbpq',name:'测试源',site_type:3,api:'csp_XBPQ',api_kind:'csp-plugin',searchable:1,filterable:1,quick_search:1,ext_json:JSON.stringify(rule),raw_json:'{}',subscription_config_origin_url:'https://fixture.test/config/index.json'};
const calls=[];
global.fetch=async (input,options)=>{
  const url=new URL(input);
  calls.push({url,options});
  assert.equal(url.hostname,'fixture.test');
  let body;
  if(url.pathname==='/config/rule.json')body=JSON.stringify({...rule,'分类':'少儿$kids#体育$sports'});
  else if(url.pathname==='/detail/1')body='<summary>测试简介</summary><section><a href="/play/1"><b>第1集</b></a><a href="/movie/2.mp4"><b>第2集</b></a></section>';
  else if(url.pathname==='/play/1')body='<script>var player_aaaa={"url":"https://fixture.test/media/test.m3u8","encrypt":0};</script>';
  else if(url.pathname==='/play/unsupported')body='<html>no direct URL</html>';
  else body='<article><a href="/detail/1" title="测试影片"><img src="/img.jpg"></a><span>更新</span></article>';
  return {ok:true,status:200,url:url.toString(),headers:{get:()=>null},text:async()=>body};
};
async function main(){
  assert.equal(isCPythonNativeAvailable(),false);
  await assert.rejects(initializeCPython('/test'),/没有 MarcoCPython 原生模块/);
  assert.equal(isQuickJSNativeAvailable(),false);
  assert.throws(createQuickJSNativeSession,/没有 MarcoQuickJS 原生模块/);
  nativePresent=true;
  assert.equal(isCPythonNativeAvailable(),true);
  assert.equal(await initializeCPython('/test'),true);
  assert.equal(isQuickJSNativeAvailable(),true);
  assert.deepEqual(parseCjysCategories('<nav><a href="/vodtype/1.html">电影</a><a href="/vodtype/24.html">综艺</a><a href="/vodtype/63.html">纪录片</a><a href="/vodtype/24.html">重复</a><a href="/voddetail/1.html">影片</a></nav>','https://cjysw.cc'),[{id:'1',name:'电影'},{id:'24',name:'综艺'},{id:'63',name:'纪录片'}]);
  const classes=await cspAdapter.getCategories(source);
  assert.deepEqual(classes.map(c=>c.id),['docs','show','cn','us','anime']);
  assert.equal(cspAdapter.getCapabilities(source).catalog.status,'supported');
  assert.equal(cspAdapter.getCapabilities({...source,ext_json:null}).catalog.status,'pending');
  assert.ok((await cspAdapter.getFilters(source,'docs'))[0].options.some(o=>o.value==='cn'));
  const catalog=await cspAdapter.getCatalog(source,{categoryId:'docs',page:2,filters:{area:'cn'}});
  assert.equal(calls.at(-1).url.pathname,'/catalog/docs/2');
  assert.equal(calls.at(-1).url.searchParams.get('area'),'cn');
  assert.equal(catalog.items[0].title,'测试影片');
  assert.equal(catalog.items[0].posterUrl,'https://fixture.test/img.jpg');
  assert.equal(catalog.hasMore,true);
  assert.equal((await cspAdapter.search(source,{keyword:'测试',page:2})).items.length,1);
  assert.equal(calls.at(-1).url.searchParams.get('q'),'测试');
  const detail=await cspAdapter.getDetail(source,catalog.items[0]);
  assert.equal(detail.overview,'测试简介');
  assert.equal(detail.episodes.length,2);
  assert.equal(detail.episodes[0].name,'第1集');
  assert.equal((await cspAdapter.getPlayback(source,detail.episodes[0])).url,'https://fixture.test/media/test.m3u8');
  assert.equal((await cspAdapter.getPlayback(source,detail.episodes[1])).url,'https://fixture.test/movie/2.mp4');
  await assert.rejects(cspAdapter.getPlayback(source,{id:'bad',name:'bad',url:'https://fixture.test/play/unsupported'}),/未支持/);
  const remote={...source,id:2,ext_json:JSON.stringify('./rule.json')};
  assert.deepEqual((await cspAdapter.getCategories(remote)).map(c=>c.id),['kids','sports']);
  assert.equal(calls.at(-1).url.pathname,'/config/rule.json');
  const withPort={...source,subscription_yingxia_ports_json:JSON.stringify({XBPQ:'https://fixture.test/port.mjs'})};
  setCspScriptRuntimeProbe(()=>false);
  assert.equal(cspAdapter.getCapabilities(withPort).catalog.status,'supported');
  assert.equal((await cspAdapter.getCategories(withPort))[0].id,'docs');
  assert.equal(cspAdapter.getCapabilities({...withPort,ext_json:null}).catalog.status,'pending');
  setCspScriptRuntimeProbe(()=>true);
  assert.match(cspAdapter.getCapabilities(withPort).catalog.reason,/映匣远程脚本/);

  assert.deepEqual((await cspAdapter.getCategories(source)).map(c=>c.id),['docs','show','cn','us','anime']);
  console.log('动态分类 / XBPQ 内联与远程规则 / 原生模块缺失诊断测试通过。');
}
main().catch(e=>{console.error(e);process.exitCode=1;});
