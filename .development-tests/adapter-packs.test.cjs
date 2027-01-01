const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const ts = require('typescript');
const Module = require('node:module');
const sha = value => require('node:crypto').createHash('sha256').update(value,'utf8').digest('hex');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename,'utf8'), {
  compilerOptions: {module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022},
}).outputText, filename);
const original = Module._load;
const secure = new Map();
Module._load = function (name, ...args) {
  if (name === 'expo-crypto') return {
    CryptoDigestAlgorithm:{SHA256:'SHA-256'},
    digestStringAsync:async(method, value) => {assert.equal(method,'SHA-256');return sha(value);},
  };
  if (name === 'expo-secure-store') return {
    getItemAsync: async k => secure.get(k), setItemAsync: async (k,v) => secure.set(k,v),
    deleteItemAsync:async k => secure.delete(k),
  };
  if (name === '../script-runtimes/quickjs-runtime' || name === 'expo-sqlite') return {};
  return original.call(this,name,...args);
};
const packs = require('../src/services/adapter-packs.ts');
const gateway = require('../src/services/spider-gateway.ts');
const { cspAdapter } = require('../src/services/source-adapters/csp-adapter.ts');
const { tvboxHttpAdapter } = require('../src/services/source-adapters/tvbox-http-adapter.ts');
const { playbackPayload, mediaResult, playbackHeaders } = require('../src/services/source-adapters/playback-payload.ts');
const { rememberPlayback, playbackForRoute, releasePlayback } = require('../src/services/playback-session.ts');
const { parseLocalTvBoxConfig } = require('../src/services/subscription-parser.ts');
const { jvmSampleFile, catalogJar, catalogDex } = require('../src/services/jvm-catalog.ts');
const { resolveCspArchive } = require('../src/services/source-adapters/csp-archive.ts');
const { setCatPawRuntimeLoader } = require('../src/services/script-runtimes/catpaw-runtime.ts');
const source = { id:3, subscription_id:8, api_kind:'csp-plugin', api:'csp_ExampleStation',
  site_key:'fixture', site_type:3, enabled:1, name:'纪录片', raw_json:'{"jar":"./station.jar","private":"skip"}',
  ext_json:'{"region":"CN"}', subscription_config_origin_url:'https://provider.example/config/a.json', searchable:1, filterable:1 };
const script = 'var rule = { title:"电视剧" };';
const pack = {schema:'marco-adapter-pack-v1',name:'扩展测试',id:'test',rules:[
  {matchApis:['CSP_EXAMPLE*'],kind:'drpy',scriptUrl:'./script',sha256:sha(script)},
  {matchNamePattern:'体育|专题',kind:'python',inlineScript:'class Spider: pass',extOverride:{type:2}},
  {matchApi:'csp_T4',kind:'t4',t4Url:'./t4',headers:{'X-Fixture':'test'}},
]};
const item = {vod_id:'1',vod_name:'演示',vod_pic:'/poster.jpg',vod_remarks:'共 2 集'};
const doc = {
  home: { class:[{type_id:'2',type_name:'电视剧'}],filters:{2:[{key:'year',name:'年代',value:[{n:'最新',v:'2026'}]}]} },
  homeVod: {list:[item]}, category:{list:[item],pagecount:4,page:2},search:{list:[item]},
  detail:{list:[{...item,vod_play_from:'A',vod_play_url:'第1集$one#第2集$two',vod_content:'简介'}]},
  play:{url:['高清','https://media.example/two.m3u8','流畅','/two-low.m3u8'],header:'{"Referer":"https://media.example/"}'},
};
const calls = [];
let native = false;
const protocol = 'marco-spider-gateway-v1';
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url,'http://localhost/');
  const reply = data => {
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(data));
  };
  let input = '';
  for await (const chunk of req) input += chunk;
  const payload = input ? JSON.parse(input) : {};
  calls.push({path:url.pathname,headers:req.headers,payload});
  if (url.pathname === '/pack') return reply(pack);
  if (url.pathname === '/script') return res.end(script);
  if (url.pathname === '/t4') return reply(url.searchParams.has('play') ? doc.play : doc.home);
  if (url.pathname.includes('redirect')) {res.writeHead(302,{Location:'/forbidden'}); return res.end();}
  if (url.pathname.includes('wrong')) return reply({ok:true,protocol:'unrelated'});
  if (url.pathname.endsWith('/health')) return reply({ok:true,protocol,deviceName:'回环测试',engine:'fixture',supportsNativeSo:native});
  if (url.pathname.endsWith('/invoke')) {
    const action = payload.action;
    if (action === 'home') return reply({ok:true,result:JSON.stringify(doc.home)});
    if (action === 'detail') return reply({data:doc.detail});
    if (action === 'play') return reply(doc.play);
    return reply({ok:true,result:doc[action]});
  }
  res.writeHead(404); res.end();
});

async function main() {
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const parsed = await packs.fetchAdapterPack(base+'/pack');
  assert.equal(calls.length,1);
  assert.equal(parsed.rules[0].scriptUrl,base+'/script');
  const installed = await packs.prepareAdapterPack(parsed);
  assert.equal(calls.length,2);
  const chosen = packs.packSource(source,[installed]);
  assert.equal(chosen.api_kind,'drpy');
  assert.equal(chosen.local_script_text,script);
  assert.equal(chosen.ext_json,source.ext_json);
  const attachment = 'https://local-spider.invalid/__ext__/settings.json';
  const zipSource = {...source, ext_json:JSON.stringify(attachment),raw_json:JSON.stringify({
    marcoPackageExt:{[attachment]:'{"category":"tv"}'},headers:{Authorization:'original-secret'},
  })};
  const zipMapped = packs.packSource(zipSource,[installed]);
  assert.equal(zipMapped.ext_json,zipSource.ext_json);
  assert.deepEqual(JSON.parse(zipMapped.raw_json).marcoPackageExt,{[attachment]:'{"category":"tv"}'});
  assert.doesNotMatch(zipMapped.raw_json,/original-secret/);
  const py = packs.packSource({...zipSource,api:'csp_Second',name:'体育台'},[installed]);
  assert.equal(py.api_kind,'python');
  assert.deepEqual(JSON.parse(py.ext_json),{type:2});
  assert.equal(JSON.parse(py.raw_json).marcoPackageExt,undefined);
  assert.equal(packs.packSource({...source,api_kind:'http-api'},[installed]),undefined);
  const catRule = {
    kind:'catpaw', matchApis:[source.api], matchSiteKey:source.site_key,
    sourceOrigin:source.subscription_config_origin_url, scriptUrl:'https://sources.example.test/index.js.md5',
    catPawSite:'/spider/fixture/3',
  };
  const catPack = packs.parseAdapterPack({...pack,rules:[catRule,{...catRule,id:'peer',matchSiteKey:'peer'}]});
  assert.equal(packs.packSource(source,[catPack]),undefined);
  let configChecks = 0;
  setCatPawRuntimeLoader(() => ({available:()=>true,invoke:async(address,scope,input)=>{
    assert.equal(address,catRule.scriptUrl);
    assert.equal(scope,catRule.sourceOrigin);
    assert.equal(JSON.parse(input).operation,'config');
    configChecks++;
    return JSON.stringify({marcoBundleRevision:'b'.repeat(64),video:{sites:[{type:3,api:catRule.catPawSite}]}});
  }}));
  const preparedCatPack = await packs.prepareAdapterPack(catPack);
  assert.equal(configChecks,1);
  const mappedCat = packs.packSource({...source,subscription_parse_services_json:'[{"url":"https://parser.example/private"}]'},[preparedCatPack]);
  assert.equal(mappedCat.api_kind,'catpaw');
  assert.equal(mappedCat.ext_json,null);
  assert.equal(mappedCat.subscription_parse_services_json,null);
  assert.equal(JSON.parse(mappedCat.raw_json).catPawRevision,'b'.repeat(64));
  assert.equal(JSON.parse(mappedCat.raw_json).catPawOpen,catRule.catPawSite);
  assert.doesNotMatch(mappedCat.raw_json,/private|station\.jar/);
  assert.equal(packs.packSource({...source,site_key:'other'},[preparedCatPack]),undefined);
  assert.equal(packs.packSource({...source,subscription_config_origin_url:'https://other.example/config.json'},[preparedCatPack]),undefined);
  await assert.rejects(packs.prepareAdapterPack(packs.parseAdapterPack({...pack,
    rules:[{...catRule,catPawSite:'/spider/missing/3'}]})), /未声明/);
  assert.throws(()=>packs.parseAdapterPack({...pack,rules:[{...catRule,matchApis:['csp_Example*']}]}),/精确 CSP/);
  setCatPawRuntimeLoader(() => null);
  assert.equal(packs.hasUnavailableCatPawPack(source,[preparedCatPack]),true);
  assert.equal(packs.hasUnavailableCatPawPack({...source,site_key:'other'},[preparedCatPack]),false);
  assert.equal(packs.packSource(source,[preparedCatPack]),undefined);
  assert.equal(packs.packSource(source,[preparedCatPack,installed]).api_kind,'drpy');
  assert.throws(()=>packs.parseAdapterPack({...pack,rules:[{kind:'js', matchApis:['csp_A*B'],inlineScript:'x'}]}),/无效/);
  assert.throws(()=>packs.parseAdapterPack({...pack,rules:[{kind:'js',matchNamePattern:'(a+)+',inlineScript:'x'}]}),/简化/);
  await assert.rejects(packs.prepareAdapterPack({...installed,rules:[{...installed.rules[0],inlineScript:'tampered'}]}),/校验失败/);
  const t4 = packs.packSource({...source,api:'csp_T4'},[installed]);
  assert.equal(t4.site_type,4);
  const result = await tvboxHttpAdapter.getPlayback(t4,{url:'two',lineName:'A'});
  assert.equal(result.url,doc.play.url[1]);
  assert.equal(result.variants[1].label,'流畅');
  assert.equal(calls.at(-1).headers['x-fixture'],'test');

  for (const invalid of ['http://host.example','http://10.0.0.1.example','https://a:b@example.test','file:///bad','https://x?token=x']) {
    assert.throws(()=>gateway.gatewayBaseUrl(invalid));
  }
  assert.equal(gateway.gatewayBaseUrl('http://192.168.0.5:9981/'),'http://192.168.0.5:9981');
  assert.equal(cspAdapter.getCapabilities(source).catalog.status,'pending');
  await assert.rejects(gateway.checkGateway(base+'/wrong',''),/协议/);
  await assert.rejects(gateway.checkGateway(base+'/redirect','test'));
  assert.equal(calls.some(c=>c.path === '/forbidden'),false);
  await gateway.checkGateway(base+'/one','example');
  assert.equal(gateway.gatewaySettings().enabled,false);
  await gateway.checkGateway(base+'/one','example',true);
  assert.equal(gateway.gatewaySettings().enabled,true);
  assert.equal(gateway.gatewaySettings().token,undefined);
  const firstRevision = gateway.gatewayVerificationRevision();
  assert.match(firstRevision,/^[a-z0-9-]+$/);
  assert.ok(!firstRevision.includes('example'));
  assert.equal(gateway.gatewaySettings().verificationId,undefined);
  const guard = {...source,api:'csp_ExampleGuard'};
  assert.equal(gateway.gatewayAvailable(guard),false);
  await gateway.checkGateway(base+'/other','');
  assert.equal(calls.at(-1).headers.authorization,undefined);
  native = true;
  await gateway.checkGateway(base+'/one','',true);
  assert.equal(gateway.gatewayAvailable(guard),true);
  assert.notEqual(gateway.gatewayVerificationRevision(),firstRevision);
  const duboku = {...source,api:'csp_WexAiDuBoKuGuard',ext_json:null};
  assert.deepEqual(cspAdapter.getCapabilities(duboku).playback,{status:'supported',reason:null});
  assert.match(cspAdapter.getCapabilities({...duboku,csp_route:'gateway'}).playback.reason,/网关/);
  assert.equal(cspAdapter.getCapabilities({...duboku,csp_route:'jvm'}).catalog.status,'pending');
  assert.equal(cspAdapter.getCapabilities({...source,csp_route:'builtin'}).catalog.status,'pending');
  assert.equal(cspAdapter.getCapabilities(source).catalog.status,'supported');
  const classes = await cspAdapter.getCategories(source);
  assert.equal(classes[0].id,'2');
  assert.equal((await cspAdapter.getFilters(source,'2'))[0].id,'year');
  assert.equal((await cspAdapter.getCatalog(source,{})).items.length,1);
  const catalog = await cspAdapter.getCatalog(source,{categoryId:'2',page:2,filters:{year:'2026'}});
  assert.equal(catalog.hasMore,true);
  assert.deepEqual(calls.at(-1).payload.params,{tid:'2',pg:2,filter:{year:'2026'}});
  await cspAdapter.search(source,{keyword:'演示',page:3});
  assert.deepEqual(calls.at(-1).payload.params,{wd:'演示',pg:3});
  const detail = await cspAdapter.getDetail(source,catalog.items[0]);
  assert.deepEqual(calls.at(-1).payload.params,{id:'1'});
  assert.equal(detail.episodes.length,2);
  const play = await cspAdapter.getPlayback(source,detail.episodes[1]);
  assert.deepEqual(calls.at(-1).payload.params,{id:'two',flag:'A'});
  assert.equal(play.url,doc.play.url[1]);
  assert.deepEqual(play.headers,{Referer:'https://media.example/'});
  assert.equal(play.variants[1].url,base+'/two-low.m3u8');
  for (const {path,headers,payload} of calls.filter(c=>c.payload.action)) {
    assert.equal(path,'/one/marco-gateway/v1/invoke');
    assert.equal(headers.authorization,'Bearer example');
    assert.equal(headers['x-marco-gateway-protocol'],protocol);
    assert.equal(payload.protocol,protocol);
    assert.deepEqual(payload.site.ext,{region:'CN'});
    assert.equal(payload.site.jar,'https://provider.example/config/station.jar');
    assert.equal(payload.site.private,undefined);
  }
  await gateway.disconnectGateway();
  assert.equal(cspAdapter.getCapabilities({...duboku,csp_route:'gateway'}).playback.status,'pending');
  assert.equal(gateway.gatewayAvailable(source),false);
  assert.equal(gateway.gatewaySettings().hasToken,true);
  await gateway.disconnectGateway(true);
  assert.equal(secure.size,0);

  const variants = mediaResult(playbackPayload({url:{values:[{n:'SD',v:'/one'},{n:'HD',v:'/two',headers:{Test:'OK'}}],position:1}},base));
  assert.equal(variants.url,base+'/two');
  assert.equal(variants.headers.Test,'OK');
  assert.equal(variants.variants.length,2);
  assert.throws(()=>mediaResult(playbackPayload({url:base,jx:1})),/解析/);
  assert.deepEqual(playbackHeaders('Referer$https://origin.test#UA$test'),{Referer:'https://origin.test',UA:'test'});
  assert.deepEqual(playbackHeaders({cookie:'safe\r\nunwanted',host:'other'}),{});
  const id = rememberPlayback(variants);
  assert.equal(playbackForRoute(id),variants);
  releasePlayback(id);
  assert.equal(playbackForRoute(id),undefined);
  const example = parseLocalTvBoxConfig(jvmSampleFile().bytes);
  assert.deepEqual(example.sites.map(s=>s.apiKind),['csp-plugin','csp-plugin']);
  assert.deepEqual(example.sites.map(s=>resolveCspArchive({...source,api:s.api,raw_json:JSON.stringify(s.raw)}).archiveUrl),[catalogJar,catalogDex]);
  assert.equal(example.sites[0].ext.list[0].episodes.length,2);
  console.log('扩展包、回环网关六项操作、T4、多清晰度和 JVM 试播订阅通过。');
}
main().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>{server.close();server.closeAllConnections();});
