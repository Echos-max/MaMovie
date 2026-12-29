const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
const {parse} = require('node-html-parser');
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'), {compilerOptions:{target:ts.ScriptTarget.ES2022, module:ts.ModuleKind.CommonJS}}
).outputText,filename);
const {cspAdapter: adapter} = require('../src/services/source-adapters/csp-adapter.ts');
const {selectNodes,selectText,captureValue} = require('../src/services/source-adapters/rule-selectors.ts');
const {parseTvBoxConfig} = require('../src/services/subscription-parser.ts');

const address = 'https://station.example.test';
const catalog = '<div class="row"><a href="/detail/42" title="同一长剧"><img data-src="/poster.jpg"><span>全两集</span></a></div>';
const nav = '<ul id="categories"><li><a href="/type/2">剧集</a></li><li><a href="/type/1">电影</a></li></ul>';
const series = '<h1>同一长剧</h1><p class="desc">一次旅程</p><b class="actor">林一 / 林二</b>' +
  '<h3>主线</h3><h3>备用</h3>' +
  '<section><a href="/play/1">第1集</a><a href="/play/2">第2集</a></section>' +
  '<section><a href="/alt1.mp4">第1集</a><a href="/alt2.mp4">第2集</a></section>';
const calls = [];
const xpath = {
  homeUrl: address, cateNode:'//ul[@id="categories"]/li/a', cateId:'/@href',cateIdR:'/type/(\\d+)',cateName:'/text()',
  cateUrl:'/list/{cateId}/{catePg}',filterUrl:'/list/{cateId}/{catePg}?year={year}',
  filters:{2:[{key:'year',name:'年份',value:[{v:'2025',n:'2025'}]}]},
  homeVodNode:"//div[contains(@class,'row')]/a", homeVodName:'/@title',homeVodId:'/@href',
  homeVodIdR:'/detail/(\\d+)',homeVodImg:'/img/@data-src',homeVodMark:'/span/text()',
  searchUrl:'/search?wd={wd}&page={pg}',scVodNode:'json:$.data.rows',scVodName:'name',scVodId:'url',scVodIdR:'/detail/(\\d+)',scVodImg:'pic',
  dtUrl:'/detail/{vid}',dtName:'//h1/text()',dtDesc:'//p[@class="desc"]/text()',dtActor:'//b[@class="actor"]/text()',
  dtFromNode:'//h3',dtFromName:'/text()',dtUrlNode:'//section',dtUrlSubNode:'.//a',dtUrlId:'/@href',dtUrlName:'/text()',playUrl:'{playUrl}',
};
const xyq = {
  主页url:address,分类名称:'剧集&电影',分类值:'2&1',分类链接:'/list/{cateId}/{catePg}',分类列表数组规则:'.row&&a',
  分类片单标题:'a&&title',分类片单图片:'img&&data-src',分类片单链接:'a&&href',分类片单副标题:'span&&Text',
  搜索链接:'/search;post;wd={wd}&page={pg}',搜索列表数组规则:'json:$.data.rows',搜索片单标题:'name',搜索片单链接:'url',搜索片单图片:'pic',
  线路列表数组规则:'h3',线路标题:'Text',播放列表数组规则:'section',选集列表数组规则:'a',选集链接:'a&&href',选集标题:'a&&Text',
  简介详情:'.desc&&Text',演员详情:'.actor&&Text',
};
const hiker = {
  home_url:address,url:'/list/fyclass/fypage',class_name:'剧集&电影',class_url:'2&1',
  find_rule:'.row;a&&title;img&&data-src;span&&Text;a&&href',
  search_url:'/search?wd=**&page=fypage',search_find_rule:'json:$.data.rows;name;pic;url',
  detail_find_rule:'section:eq(0)&&a;Text;href',
};
const biu = {
  shouye:address,fenlei:'剧集$/list/2/#电影$/list/1/', qishiye:'1',
  jiequshuzuqian:'<div class="row"',jiequshuzuhou:'</div>',
  biaotiqian:'title="',biaotihou:'"',tupianqian:'data-src="',tupianhou:'"',lianjieqian:'href="',lianjiehou:'"',
  sousuoqian:'/search?wd=',sousuohou:'&page={pg}',sousuohouzhui:'/detail/',
  xljiequshuzuqian:'<h3>',xljiequshuzuhou:'</h3>',xlbiaotiqian:'<h3>',xlbiaotihou:'</h3>',
  bfjiequshuzuqian:'<section>',bfjiequshuzuhou:'</section>',bflianjieqian:'href="',bflianjiehou:'"',
  bfbiaotiqian:'">',bfbiaotihou:'</a>',juqingqian:'<p class="desc">',juqinghou:'</p>',
};
const site = (api,ext,id) => {
  const origin = 'https://rules.example.test/sub/config.json';
  const s = parseTvBoxConfig({sites:[{key:'tv',name:'剧集',api,type:3,searchable:1,ext}]},origin).sites[0];
  return {id,subscription_id:1,name:s.name,api:s.api,site_key:s.siteKey,site_type:s.siteType,api_kind:s.apiKind,
    searchable:1,filterable:1,ext_json:JSON.stringify(s.ext),raw_json:JSON.stringify({headers:{Cookie:'fixture=private'}}),
    subscription_config_origin_url:origin};
};
global.fetch = async (input,init) => {
  const url=new URL(input);
  calls.push({url,init});
  let body;
  if(url.href==='https://rules.example.test/rules/xpath.json'){
    body='// annotation\n'+JSON.stringify(xpath).replace(/\}$/,' ,}');
  } else {
    assert.equal(url.origin,address);
    if(url.pathname==='/') body=nav+catalog;
    else if(/^\/list\/2\/\d+$/.test(url.pathname)) body=catalog;
    else if(url.pathname==='/search'){
      const params=init.method==='POST'?new URLSearchParams(init.body):url.searchParams;
      assert.equal(params.get('wd'),'中文 & +/片');
      assert.equal(params.get('page'),'1');
      const row={url:'/detail/42',id:'42',name:'同一长剧',pic:'/poster.jpg'};
      body=JSON.stringify({data:{rows:[row]},list:[row]});
    } else if(url.pathname==='/detail/42') body=series;
    else if(url.pathname==='/play/2') body='<video><source src="https://media.example.test/ch2.m3u8"></video>';
    else if(url.pathname==='/play/1') body='<script>var player_data={"encrypt":2,"url":"https://media.example.test/opaque.m3u8"}</script>';
    else throw new Error('Unexpected request '+input);
  }
  return {url:url.href,ok:true,status:200,headers:new Headers(),text:async()=>body};
};

async function main() {
  const doc=parse(nav+series);
  assert.equal(selectNodes(doc,'//section[1]/a[last()]',true)[0].text,'第2集');
  assert.equal(selectText(doc,"//ul/li/a[starts-with(@href,'/type/')]/@href",true),'/type/2');
  assert.equal(selectNodes(doc,"//a[contains(@href,'play') and not(@href='/play/2')]",true).length,1);
  assert.equal(selectText(doc,'section,1&&a,-1&&href'),'/alt2.mp4');
  assert.throws(()=>captureValue('a','(a+)+'),/复杂/);
  const sources=[site('csp_XPathMacFilterGuard','../rules/xpath.json',1),site('csp_XYQHiker',xyq,2),
    site('csp_HikerGuard',hiker,3),site('csp_XBiubiu2',biu,4)];
  for(const source of sources) {
    const tag=source.api;
    assert.equal(adapter.getCapabilities(source).catalog.status,'supported',tag);
    const categories=await adapter.getCategories(source);
    assert.deepEqual(categories.map(x=>x.name),['剧集','电影'],tag);
    const page=await adapter.getCatalog(source,{categoryId:categories[0].id,page:2});
    assert.equal(calls.at(-1).url.pathname,'/list/2/2',tag);
    assert.equal(page.items[0].title,'同一长剧',tag);
    assert.equal(page.items[0].posterUrl,address+'/poster.jpg',tag);
    assert.equal(page.items[0].detailUrl,address+'/detail/42',tag);
    const search=await adapter.search(source,{keyword:'中文 & +/片',page:1});
    assert.equal(search.items[0].detailUrl,page.items[0].detailUrl,tag);
    if (source.id===2) assert.equal(calls.at(-1).init.method,'POST');
    const detail=await adapter.getDetail(source,page.items[0]);
    if (source.id!==3) {
      assert.equal(detail.overview,'一次旅程',tag);
      assert.deepEqual(detail.episodes.map(ep=>ep.lineName),['主线','主线','备用','备用'],tag);
      assert.equal((await adapter.getPlayback(source,detail.episodes[3])).url,address+'/alt2.mp4',tag);
    }
    if(source.id<3) assert.deepEqual(detail.actors,['林一','林二']);
    assert.equal(detail.episodes[1].name,'第2集',tag);
    const player=await adapter.getPlayback(source,detail.episodes[1]);
    assert.equal(player.url,'https://media.example.test/ch2.m3u8',tag);
    assert.equal(player.headers.Referer,address+'/play/2');
    assert.equal(player.headers.Cookie,undefined);
    await assert.rejects(adapter.getPlayback(source,detail.episodes[0]),/未提供|未支持/);
    console.log('Passed',tag);
  }
  assert.equal(calls.filter(c=>c.url.hostname==='rules.example.test').length,1);
  const filters=await adapter.getFilters(sources[0],'2');
  assert.equal(filters[0].options[1].value,'2025');
  await adapter.getCatalog(sources[0],{categoryId:'2',page:1,filters:{year:'2025'}});
  assert.equal(calls.at(-1).url.search,'?year=2025');
  const reversed=site('csp_XYQBiuGuard',{...xyq,分类起始页码:0,选集倒序:'是'},9);
  const result=await adapter.getCatalog(reversed,{categoryId:'2',page:1});
  assert.equal(calls.at(-1).url.pathname,'/list/2/0');
  const again=await adapter.getDetail(reversed,result.items[0]);
  assert.equal(again.episodes[0].name,'第2集');
  assert.equal(again.episodes[2].url,address+'/alt2.mp4');
  const invalid=site('csp_XPath',{},10);
  assert.equal(adapter.getCapabilities(invalid).catalog.status,'pending');
  const unsafe=site('csp_Hiker',{...hiker,find_rule:'js:throw 42'},11);
  await assert.rejects(adapter.getCatalog(unsafe,{categoryId:'2'}),/脚本/);
}
main().catch(e=>{console.error(e);process.exitCode=1});
