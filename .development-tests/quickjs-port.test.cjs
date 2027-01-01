const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
const { createServer } = require('node:http');
const realFetch = global.fetch;
let dependencyOrigin;
require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText, filename);

async function createQuickJSRuntimeSession() {
  const child = spawn(process.argv[2],[],{stdio:['pipe','pipe','inherit']});
  const lines = createInterface({input:child.stdout})[Symbol.asyncIterator]();
  const exit = once(child,'exit');
  async function evaluate(mode, code) {
    child.stdin.write(mode + Buffer.byteLength(code) + '\n' + code);
    let {value} = await lines.next();
    while (value?.startsWith('HTTP ')) {
      const {url, options} = JSON.parse(value.slice(5));
      assert.equal(new URL(url).origin, dependencyOrigin);
      assert.equal(options.cookies,false);
      assert(!Object.keys(options.headers ?? {}).some(key => /^(cookie|authorization)$/i.test(key)));
      const result = await realFetch(url,{headers:options.headers});
      const response = JSON.stringify({ok:result.ok,status:result.status,url:result.url,body:await result.text()});
      child.stdin.write(Buffer.byteLength(response) + '\n' + response);
      ({value} = await lines.next());
    }
    if (value === 'ERROR' || !value) throw new Error('QuickJS failed at ' + code.slice(0,80));
    return JSON.parse(value);
  }
  return {
    execute: code => evaluate('J',code),
    executeModule(code,url) {
      if (url === 'https://local-spider.invalid/root/entry.mjs') return evaluate('Z',code);
      if (dependencyOrigin && new URL(url).origin === dependencyOrigin) return evaluate('R',url + '\n' + code);
      assert.equal(url,'https://example.test/port.js');
      return evaluate('M',code);
    },
    async dispose() {
      child.stdin.end();
      assert.equal((await exit)[0],0);
    },
  };
}
const load = Module._load;
Module._load = function (name,...rest) {
  if (name === '../script-runtimes/quickjs-runtime') return {createQuickJSRuntimeSession};
  if (name === 'expo-sqlite') return {};
  if (name === '../script-runtimes/python-runtime') return {};
  return load.call(this,name,...rest);
};
const parser = require('../src/services/subscription-parser.ts');
const runtime = require('../src/services/source-adapter-runtime.ts');
const script = `
import {local,base64Encode,base64Decode,load,Crypto} from 'assets://js/lib/cat.js';
import {Spider} from 'catvod';
export function __jsEvalReturn() {
  return {
    async init(config) {
      if (load('<h2>真实模块</h2>')('h2').text() !== '真实模块' || !Crypto) throw Error('cat asset');
      if (md5X('abc') !== '900150983cd24fb0d6963f7d28e17f72') throw Error('crypto');
      if (nativeCrypto({op:'hash',alg:'sha256',dataText:'abc'}).hex !== 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad') throw Error('hash');
      if (Buffer.from(nativeCrypto({op:'random',count:16}).data,'base64').length !== 16) throw Error('random');
      if (ungzip(gzip('影片')) !== '影片') throw Error('gzip');
      const url=new URL('../api?a=1','https://example.test/path/a');url.searchParams.set('q','影片');
      if(url.href!=='https://example.test/api?a=1&q=%E5%BD%B1%E7%89%87') throw Error('URL');
      if(pdfh('<div><div><a href="/x">影片</a></div></div>','div div a&&href')!=='/x') throw Error('selector');
      await new Promise(resolve=>setTimeout(resolve,5));
      ENV.set('test','ok'); if(ENV.get('test')!=='ok') throw Error('ENV');
      const p=await import('pako'); if(!p.gzip) throw Error('pako alias');
      const gbk=await import('assets://js/lib/gbk.js'); if(typeof gbk.gbkTool!=='function')throw Error('gbk');
      const similarity=await import('similarity');if(similarity.compareTwoStrings('xy','xy')!==1)throw Error('similarity');
      const tpl=await import('assets://js/lib/模板.js');if(typeof tpl.default.getMubans!=='function')throw Error('template');
      const rsa=await import('jsencrypt');if(typeof rsa.default!=='function')throw Error('jsencrypt');

      if (typeof Spider !== 'function' || config.stype !== 3 || config.skey !== 'demo' || config.ext !== 'test') throw Error('bad init');
      if (base64Decode(base64Encode('电影')) !== '电影') throw Error('base64');
    },
    home() {
      const reply = req('https://example.test/api');
      if(reply.code !== 200 || reply.content !== 'ok') throw Error('req');
      local.set('test','status','ready');
      return {class:[{type_id:7,type_name:'电影'}],filters:{7:[{key:'genre',name:'类型',value:[{n:'剧情',v:'d'}]}]}};
    },
    homeVod(){return {list:[{vod_id:'rec',vod_name:'推荐'}]};},
    category(id,page,filter,values) {
      if(id!=='7'||page!==2||!filter||values.genre!=='d'||local.get('test','status')!=='ready') throw Error('category');
      return {list:[{vod_id:'x',vod_name:'影片'}],page:2,pagecount:3};
    },
    search(keyword,quick,page) {
      if(quick || page!==1) throw Error('search');
      return JSON.stringify({list:[{vod_id:'x',vod_name:keyword}]});
    },
    detail(id) {
      if(id!=='x') throw Error('detail id');
      return {list:[{vod_id:id,vod_name:'影片',vod_play_from:'line',vod_play_url:'第1集$token'}]};
    },
    play(flag,id) {
      if(flag!=='line'||id!=='token') throw Error('play');
      return {parse:0,url:joinUrl('https://example.test/path/a','../movie.mp4'),header:{Referer:'https://example.test/'}};
    }
  };
}`;
async function testRemoteDependencies(source) {
  const requests = new Map();
  const files = new Map([
    ['/js/main.cjs', "const data = require('./shortcut.cjs'); if (data !== module.require('./shortcut.cjs')) throw Error('commonjs cache'); if (require('./plain') !== 7 || require('./folder').value !== 8 || require('./pkg').value !== 9 || !require.resolve('./pkg').endsWith('/pkg/dist/main.js')) throw Error('extensionless/package resolution'); try { require('./locked'); throw Error('accepted unauthorized dependency'); } catch(e) { if (!String(e).includes('HTTP 403')) throw e; } module.exports = {home() {return {class:[{type_id:'remote',type_name:data.title}]};}};"],
    ['/js/lib/catalog.cjs', "module.exports = require('./labels.json');"],
    ['/js/lib/labels.json','{"title":"Remote JS"}'],
    ['/js/plain.js','module.exports = 7;'],
    ['/js/folder/index.cjs','exports.value = 8;'],
    ['/js/pkg/package.json','{"exports":{".":{"require":"./dist/main"}}}'],
    ['/js/pkg/dist/main.js','module.exports = require("./value");'],
    ['/js/pkg/dist/value.json','{"value":9}'],
    ['/js/locked.js','module.exports = 123;'],
    ['/js/esm.mjs', "import {title} from './shortcut.mjs'; export default {home() {return {class:[{type_id:'remote',type_name:title}]};}};"],
    ['/js/lib/catalog.mjs', "import label from './label.mjs'; export const title = label + (import.meta.url.endsWith('/lib/catalog.mjs') ? ' redirect' : ' incorrect');"],
    ['/js/lib/label.mjs', "export default 'Remote ESM';"],
    ['/drpy/drpy2.js', "globalThis.engineConfig = $.require('./engine.cjs');"],
    ['/drpy/engine.cjs', "module.exports = {prefix:'Remote'};"],
    ['/drpy/rules/show.mjs', "const data = await $.import('./labels.mjs'); export default {class_name:engineConfig.prefix + ' ' + data.title,class_url:'remote'};"],
    ['/drpy/rules/labels.mjs', "import {label} from './label.mjs'; export const title = label;"],
    ['/drpy/rules/label.mjs', "export const label='Drpy';"],
  ]);
  const server = createServer((req,res)=>{
    const path = new URL(req.url,dependencyOrigin).pathname;
    requests.set(path, (requests.get(path) ?? 0) + 1);
    if (path === '/js/shortcut.cjs' || path === '/js/shortcut.mjs') {
      res.writeHead(302,{Location:path.replace('shortcut','lib/catalog')}).end();
      return;
    }
    if (path === '/js/locked') { res.writeHead(403).end(); return; }
    if (!files.has(path)) { res.writeHead(404).end(); return; }
    res.writeHead(200,{'Content-Type':'text/plain'}).end(files.get(path));
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  dependencyOrigin = 'http://127.0.0.1:' + server.address().port;
  const previousFetch = global.fetch;
  global.fetch = realFetch;
  try {
    const inputs = [
      {id:20,api_kind:'javascript',api:dependencyOrigin+'/js/main.cjs',ext_json:null},
      {id:21,api_kind:'javascript',api:dependencyOrigin+'/js/esm.mjs',ext_json:null},
      {id:22,api_kind:'drpy',api:dependencyOrigin+'/drpy/drpy2.js',ext_json:JSON.stringify(dependencyOrigin+'/drpy/rules/show.mjs')},
    ];
    for (const [index, input] of inputs.entries()) {
      const value = {...source,...input,subscription_config_origin_url:dependencyOrigin+'/config.json'};
      const categories = await runtime.getSourceCategories(value);
      assert.equal(categories[0].name,['Remote JS','Remote ESM redirect','Remote Drpy'][index]);
    }
    assert.equal(requests.get('/js/shortcut.cjs'),1);
    assert.equal(requests.get('/js/lib/labels.json'),1);
    assert.equal(requests.get('/js/plain.js'),1);
    assert.equal(requests.get('/js/pkg/package.json'),1);
    assert.equal(requests.get('/js/pkg/dist/main.js'),1);
    assert.equal(requests.get('/js/pkg/dist/value.json'),1);
    assert.equal(requests.get('/js/folder/index.cjs'),1);
    assert.equal(requests.get('/js/locked.js'),undefined);
    assert.equal(requests.get('/js/lib/label.mjs'),1);
    assert.equal(requests.get('/drpy/rules/label.mjs'),1);
  } finally {
    global.fetch = previousFetch;
    dependencyOrigin = undefined;
    await new Promise(resolve=>server.close(resolve));
  }
}
global.fetch = async url => {
  assert.equal(url,'https://example.test/port.js');
  return {ok:true,url,text:async()=>script};
};
async function main() {
  const config = parser.parseTvBoxConfig({yingxiaPorts:{Demo:'../port.js'},
    sites:[{key:'demo',api:'csp_Demo',type:3,ext:'test',header:{Cookie:'fixture=yes'}}]},
    'https://example.test/path/config.json');
  const site=config.sites[0];
  const source={id:1,subscription_id:1,site_type:site.siteType,api:site.api,site_key:site.siteKey,
    api_kind:site.apiKind,raw_json:JSON.stringify(site.raw),ext_json:JSON.stringify(site.ext),
    searchable:1,quick_search:1,filterable:1,subscription_config_origin_url:config.configOriginUrl,
    subscription_yingxia_ports_json:JSON.stringify(config.yingxiaPorts)};
  assert.equal((await runtime.getSourceCatalog(source)).items[0].id,'rec');
  assert.equal((await runtime.getSourceCategories(source))[0].id,'7');
  assert.equal((await runtime.getSourceFilters(source,'7'))[0].id,'genre');
  const page = await runtime.getSourceCatalog(source,{categoryId:'7',page:2,filters:{genre:'d'}});
  assert.equal(page.hasMore,true);
  const found = await runtime.searchSourceMovies(source,{keyword:'影片'});
  assert.equal(found.items[0].title,page.items[0].title);
  const detail=await runtime.getSourceMovieDetail(source,found.items[0]);
  const play=await runtime.getSourcePlayback(source,detail.episodes[0]);
  assert.equal(play.url,'https://example.test/movie.mp4');
  assert.equal(play.headers.Referer,'https://example.test/');
  assert.equal(play.headers.Cookie,'fixture=yes');
  const drpy = {...source, id:2, api_kind:'drpy', api:'https://example.test/drpy2.js',
    ext_json:JSON.stringify('https://example.test/port.js')};
  global.fetch = async url => ({ok:true, url, text:async () => url.endsWith('drpy2.js')
    ? 'globalThis.engineReady=true;'
    : `import {load} from 'cheerio';
      export default {
      host:'https://example.test',class_name:'电影',class_url:'8',
      filter:{8:[{key:'year',name:'年份',value:[{n:'今年',v:'2026'}]}]},
      url:'/api/fyclass/fypage/fyfilter',filter_url:'{{fl.year}}',
      一级:function(html) {
        if (html !== 'ok') throw Error('failed request');
        return [{vod_id:'1',vod_name:load('<b>Drpy</b>')('b').text(),vod_pic:'/poster.jpg'}];
      }
    };`});
  assert.equal((await runtime.getSourceCategories(drpy))[0].id,'8');
  assert.equal((await runtime.getSourceFilters(drpy,'8'))[0].id,'year');
  const catalog = await runtime.getSourceCatalog(drpy,{categoryId:'8',page:2,filters:{year:'2026'}});
  assert.equal(catalog.items[0].posterUrl,'https://example.test/poster.jpg');
  assert.equal(catalog.items[0].title,'Drpy');
  const classic = {...drpy,id:3};
  global.fetch = async url => ({ok:true,url,text:async()=>url.endsWith('drpy2.js')
    ? 'globalThis.engineReady=true;'
    : `var rule={host:'https://example.test',class_name:'电影',class_url:'9',url:'/api',homeUrl:'/api',推荐:'js: setResult([{vod_id:1,vod_name:"推荐"}])',一级:'js: setResult([{vod_id:2,vod_name:"分类"}])',lazy:'js: input={parse:0,url:input}'}`});
  assert.equal((await runtime.getSourceCatalog(classic)).items[0].title,'推荐');
  assert.equal((await runtime.getSourceCatalog(classic,{categoryId:'9'})).items[0].title,'分类');
  assert.equal((await runtime.getSourcePlayback(classic,{id:'1',name:'1',url:'https://example.test/movie.mp4'})).url,'https://example.test/movie.mp4');
  const local = {...drpy,id:4,ext_json:null,local_script_text:`
    var rule = {host:'https://example.test',detailUrl:'/api/series/fyid',
      二级:{title:'h1&&Text',tabs:'span',lists:'section:eq(#id)&&a',list_url:'href',list_text:'Text'}};
  `};
  const episodes=(await runtime.getSourceMovieDetail(local,{id:'test',title:'Series',sourceId:4})).episodes;
  assert.deepEqual(episodes.map(episode=>episode.lineName),['A','A','B','B']);
  assert.equal((await runtime.getSourcePlayback(local,episodes[3])).url,'https://example.test/b2.m3u8');
  const direct={...local,id:5,local_script_text:`
    __drpy.detail=id=>({list:[{vod_id:id,vod_name:'Series',vod_play_from:'B',vod_play_url:'2$token-2'}]});
    __drpy.play=(flag,id)=>{if(flag!=='B'||id!=='token-2')throw Error('play id changed');return {url:'https://example.test/2.mp4'}};
  `};
  const directDetail=await runtime.getSourceMovieDetail(direct,{id:'test',title:'Series',sourceId:5});
  assert.equal((await runtime.getSourcePlayback(direct,directDetail.episodes[0])).url,'https://example.test/2.mp4');
  const packaged = {
    ...source, id:6, api_kind:'javascript', api:'https://local-spider.invalid/root/entry.mjs',
    local_script_path:'root/entry.mjs',
    local_script_text: "import {title} from 'fixture/labels'; export default { home() { return {class:[{type_id:'zip',type_name:title}]};} };",
    local_script_files:{
      'root/node_modules/fixture/package.json':'{"exports":{"./*":{"import":["./missing/*.mjs","./lib/*.mjs"],"require":"./lib/*.cjs"}}}',
      'root/node_modules/fixture/lib/labels.mjs':"import {dirname,join} from 'node:path'; import {createRequire} from 'node:module'; import {readFileSync} from 'node:fs'; const rq = createRequire(import.meta.url); export const title = rq('./labels.cjs') + readFileSync(join(dirname(import.meta.url), 'suffix.txt'));",
      'root/node_modules/fixture/lib/suffix.txt':' dependency',
      'root/late.mjs':"export const tail = ' async';",
      'root/names.cjs':"const fs = module.require('node:fs'); module.exports = fs.readdirSync(__dirname, {withFileTypes:true}).find(entry => entry.isFile() && entry.name === 'late.mjs').name;",
      'root/node_modules/fixture/lib/data.json':'{"suffix":" dependency"}',
      'root/node_modules/fixture/lib/labels.cjs':"module.exports = 'ZIP';",
    },
  };
  assert.equal((await runtime.getSourceCategories(packaged))[0].name,'ZIP dependency');
  const drpyZip = {...packaged,id:7,api_kind:'drpy',ext_json:null,
    local_script_text:"import {title} from 'fixture/labels'; const name = $.require('./names.cjs'); const late = await $.import('./' + name); export default {class_name:title + late.tail,class_url:'zip'};",
  };
  assert.equal((await runtime.getSourceCategories(drpyZip))[0].name,'ZIP dependency async');
  await testRemoteDependencies(source);
  console.log('QuickJS native port and Drpy ESM/classic, package exports, JSON and CommonJS dependencies passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
