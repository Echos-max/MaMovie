const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const http = require('node:http');
const {once} = require('node:events');
require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions:{
    target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS,
  }}).outputText,filename);
const {tvboxHttpAdapter: adapter} = require('../src/services/source-adapters/tvbox-http-adapter.ts');
const {forwardedSiteHeaders} = require('../src/services/source-adapters/t4-request.ts');

const calls = [];
const series = {vod_id:'show&x=一?',vod_name:'长剧一',vod_pic:'/cover.jpg',vod_year:'2026'};
const category = '长剧 & 电视剧';
const home = {class:[{type_id:category,type_name:'电视剧'}],list:[series],
  filters:{[category]:[{key:'tag',name:'题材',value:[{v:'武侠',n:'武侠'}]}]}};
const opaque = 'opaque:$@@/?x=1&y=2';
const remote = '{"说明":"远程配置"}';
const service = http.createServer(async (request,response) => {
  const url = new URL(request.url,'http://localhost');
  let input = '';
  for await (const part of request) input += part;
  const params = Object.fromEntries(input ? new URLSearchParams(input) : url.searchParams);
  calls.push({url,params,input,method:request.method,headers:request.headers});
  function reply(value) {response.setHeader('Content-Type','application/json');response.end(JSON.stringify(value));}
  if (url.pathname === '/config') return response.end(remote);
  if (url.pathname === '/bad') return reply([]);
  if (url.pathname === '/redirect-forbidden') {
    response.writeHead(307,{location:'https://outside.invalid/t4'});return response.end();
  }
  if (/^\/redirect-(30[12378])$/.test(url.pathname)) {
    response.writeHead(Number(url.pathname.slice(-3)),{location:'/t4?target=1'});return response.end();
  }
  if ('play' in params) return reply({url:['原画','/movie.m3u8','流畅','https://edge.example.test/file.mp4'],
    header:'{"Referer":"https://video.example.test/"}'});
  if ('ids' in params) return reply({list:[{...series,vod_play_from:'线路&一',
    vod_play_url:'第1集$https://host.example.test/file.mp4#第2集$'+opaque}]});
  if ('wd' in params || 't' in params) return reply({list:[series],pagecount:4});
  reply(home);
});

async function main() {
  service.listen(0,'127.0.0.1');
  await once(service,'listening');
  const base = 'http://127.0.0.1:'+service.address().port;
  const source = {id:44,subscription_id:8,site_key:'standard-t4',name:'接口测试',site_type:4,
    api_kind:'http-api',api:base+'/t4?tenant=sample',ext_json:JSON.stringify(base+'/config'),
    raw_json:JSON.stringify({headers:{Authorization:'Fixture',Cookie:'session=fixture'}}),searchable:1,filterable:1};
  const categories = await adapter.getCategories(source);
  assert.equal(categories[0].id,category);
  assert.equal(calls.length,2);
  assert.equal(calls[0].url.pathname,'/config');
  assert.deepEqual(calls.at(-1).params, {tenant:'sample',filter:'true',extend:remote});
  const recommendations = await adapter.getCatalog(source,{});
  assert.equal(recommendations.items[0].id,series.vod_id);
  assert.equal(calls.length,2);
  const options = await adapter.getFilters(source,category);
  assert.equal(options[0].id,'tag');
  const page = await adapter.getCatalog(source,{categoryId:category,page:3,filters:{tag:'武侠',area:'中国',year:'2026',pg:'6',malicious:'no'}});
  assert.equal(page.hasMore,true);
  const data = calls.at(-1).params;
  assert.deepEqual(Object.keys(data).sort(),['ac','ext','extend','pg','t','tenant']);
  assert.equal(data.ac,'detail');
  assert.equal(data.pg,'3');
  assert.equal(data.t,category);
  assert.doesNotMatch(data.ext,/[+/]/);
  assert.deepEqual(JSON.parse(Buffer.from(data.ext,'base64url').toString()),{tag:'武侠',area:'中国',year:'2026'});
  await adapter.getCatalog(source,{categoryId:category});
  assert.equal(calls.at(-1).params.ext,'e30=');
  const result = await adapter.search(source,{keyword:'长剧 & ?',page:2});
  assert.deepEqual(calls.at(-1).params,{tenant:'sample',wd:'长剧 & ?',pg:'2',quick:'false',extend:remote});
  assert.equal(calls.at(-1).headers.authorization,'Fixture');
  assert.equal(calls.at(-1).headers.cookie,'session=fixture');
  const detail = await adapter.getDetail(source,result.items[0]);
  assert.equal(calls.at(-1).params.ids,series.vod_id);
  assert.equal(detail.episodes[1].url,opaque);
  await adapter.getPlayback(source,detail.episodes[0]);
  assert.equal(calls.at(-1).params.play,'https://host.example.test/file.mp4');
  const resolved = await adapter.getPlayback(source,detail.episodes[1]);
  assert.deepEqual(calls.at(-1).params,{tenant:'sample',play:opaque,flag:'线路&一',extend:remote});
  assert.equal(resolved.headers.Referer,'https://video.example.test/');
  assert.equal(resolved.headers.Authorization,'Fixture');
  assert.equal(resolved.url,base+'/movie.m3u8');
  assert.equal(resolved.variants[1].headers.Authorization,undefined);
  assert.equal(resolved.variants[1].headers.Cookie,undefined);
  assert.equal(calls.filter(c=>c.url.pathname==='/config').length,1);
  const newVersion={...source,script_override_revision:2};
  await Promise.all([adapter.search(newVersion,{keyword:'a'}),adapter.search(newVersion,{keyword:'b'})]);
  assert.equal(calls.filter(c=>c.url.pathname==='/config').length,2);
  const long = '中文配置&'.repeat(123);
  const large = {...source,ext_json:JSON.stringify(long)};
  await adapter.search(large,{keyword:'中文&测试'});
  const sent = calls.at(-1);
  assert.equal(sent.method,'POST');
  assert.equal(sent.params.extend,long);
  assert.equal(sent.params.wd,'中文&测试');
  assert.equal(sent.url.search,'?tenant=sample');
  assert.match(sent.headers['content-type'],/^application\/x-www-form-urlencoded/);
  for (const status of [307,308,301,302,303]) {
    await adapter.search({...large,api:base+'/redirect-'+status},{keyword:'跳转'});
    assert.equal(calls.at(-1).method,status>=307?'POST':'GET');
    if (status>=307) assert.equal(calls.at(-1).params.extend,long);
    else assert.equal(calls.at(-1).input,'');
  }
  await assert.rejects(adapter.search({...large,api:base+'/redirect-forbidden'},{keyword:'跳转'}),/跨越站点/);
  await assert.rejects(adapter.search({...large,api:base+'/bad'},{keyword:'异常'}),/JSON 对象/);
  assert.deepEqual(forwardedSiteHeaders({Authorization:'Fixture',Cookie:'test','X-Secret':'do-not-pass',Accept:'application/json'},
    new URL(base),new URL('https://other.example.test/')),{Accept:'application/json'});
  console.log('T4 分类、筛选分页、扩展、搜索、详情、选集、重定向与跨站隔离通过。');
}
main().catch(error=>{console.error(error);process.exitCode=1}).finally(()=>service.close());
