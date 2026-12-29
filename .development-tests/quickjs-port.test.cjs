const assert = require('node:assert/strict');
const Module = require('node:module');
const fs = require('node:fs');
const ts = require('typescript');
const { spawn } = require('node:child_process');
const { createInterface } = require('node:readline');
const { once } = require('node:events');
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
    const {value} = await lines.next();
    if (value === 'ERROR' || !value) throw new Error('QuickJS failed at ' + code.slice(0,80));
    return JSON.parse(value);
  }
  return {
    execute: code => evaluate('J',code),
    executeModule(code,url) {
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
      if(id!=='7'||page!=='2'||!filter||values.genre!=='d'||local.get('test','status')!=='ready') throw Error('category');
      return {list:[{vod_id:'x',vod_name:'影片'}],page:2,pagecount:3};
    },
    search(keyword,quick,page) {
      if(quick || page!=='1') throw Error('search');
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
  console.log('QuickJS native port and Drpy ESM/classic, multiline episodes and opaque play IDs passed.');
}
main().catch(error=>{console.error(error);process.exitCode=1;});
