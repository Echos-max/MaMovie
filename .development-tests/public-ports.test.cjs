const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename,'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText, filename);
const {fetchAndParseTvBoxConfig} = require('../src/services/subscription-parser.ts');
const {cspAdapter} = require('../src/services/source-adapters/csp-adapter.ts');
const {setCspJvmModuleLoader} = require('../src/services/source-adapters/csp-jvm-port.ts');
const {cctvDramaUrl,cctvDramaApi,cctvLibraryUrl,cctvLibraryApi} = require('../src/services/cctv-drama-source.ts');
const config = process.argv[2] ? fs.readFileSync(process.argv[2]) : JSON.stringify({
  sites:[{key:'Douban',api:'csp_NewDouBanGuard',type:3,searchable:0},
    {key:'biliys',api:'csp_BiliYsGuard',type:3,ext:{json:'https://topics.example.test/bili.json'}},
    {key:'other',api:'csp_Unknown',type:3},{key:'ikan',api:'csp_WexAiIkanBotGuard',type:3},
    {key:'stories',api:'csp_ChildrenAiTuTuGuard',type:3},
    {key:'hongguo',api:'csp_ManJuAiHongGuoGuard',type:3},
    {key:'hema',api:'csp_ManJuAiHeMaGuard',type:3}],
});
let mode = 'fixture';
let publicCalls = 0;
global.fetch = async (input, init) => {
  const url = new URL(input);
  if (url.hostname === 'config.example.test') return new Response(config);
  if (url.hostname === 'www.qtfm.cn') {
    if (url.pathname === '/channels/42/') return new Response('<meta name="description" content="公开专辑简介">');
    assert.match(url.pathname, /^\/categories\/\d+\/0\/1\/$/);
    return new Response('<a class="link" href="/channels/42">专辑 历史故事</a>');
  }
  if (url.hostname === 'cn.babybus.com') {
    assert.equal(url.pathname, '/product/video');
    return new Response('<div class="album-list"><div class="album-item"><span class="album-title">测试动画</span>' +
      '<div class="detail-item"><span class="title">寻找伙伴</span></div></div></div>');
  }
  if (url.hostname === 'tv.cctv.com') {
    if (url.href === cctvLibraryUrl) {
      return new Response('<ul id="fenlei"><li datalx="">全部</li><li datalx="港澳台">港澳台</li></ul>' +
        '<ul id="pindao"><li datacd="">全部</li><li datacd="历史">历史</li></ul>' +
        '<ul id="nianfen"><li datanf="">全部</li><li datanf="2026">2026</li></ul>');
    }
    if (url.href === cctvDramaUrl) {
      return new Response('<section class="md_day160114"><header class="md_hd"><h2 class="mh_title">经典长剧</h2></header>' +
        '<div class="text_box"><h2><a href="/2010/01/02/VIDA42.shtml">《测试长剧》</a></h2></div></section>');
    }
    if (url.pathname === '/rankings/') {
      return new Response('<div class="md"><div class="md_hd">电视剧 更多</div>' +
        '<div class="jiemuguanwang18043_bangdan_con02"><ul><li><div class="text">' +
        '<a href="/2010/01/02/VIDA43.shtml">热榜长剧</a></div></li></ul></div></div>');
    }
    if (url.pathname.endsWith('/VIDA42.shtml')) {
      return new Response('<a href="/2010/01/02/VIDE2.shtml" title="第2集"></a>' +
        '<a href="http://tv.cctv.com/2010/01/02/VIDE1.shtml" title="第1集"></a>' +
        '<a href="/2010/01/02/VIDE1.shtml">第1集</a>');
    }
    assert.match(url.pathname,/\/VIDE[12]\.shtml$/);
    const pid = url.pathname.endsWith('/VIDE1.shtml') ? '1'.repeat(32) : '2'.repeat(32);
    return new Response(`<script>var guid = "${pid}";</script>`);
  }
  if (url.hostname === 'api.cntv.cn') {
    assert.equal(url.pathname,'/list/getVideoAlbumList');
    assert.equal(url.searchParams.get('fc'),'电视剧');
    assert.equal(url.searchParams.get('p'),'2');
    assert.equal(url.searchParams.get('area'),'港澳台');
    assert.equal(url.searchParams.get('sc'),'历史');
    assert.equal(url.searchParams.get('year'),'2026');
    return new Response('Callback({"data":{"list":[{"title":"《测试长剧》","url":"https://tv.cctv.com/2010/01/02/VIDA42.shtml","year":"2026"}],"total":77}});');
  }
  if (url.hostname === 'vdn.apps.cntv.cn') {
    return Response.json({
      ack:'yes',public:'1',play:'1',is_protected:url.searchParams.get('pid')==='2'.repeat(32)?'1':'0',
      is_preview:'0',is_invalid_copyright:'0',hls_url:'https://cdn.example.test/master.m3u8',
    });
  }
  if (url.hostname === 'topics.example.test') {
    return Response.json({
      class: [{type_id:'动漫合集',type_name:'动漫'}],
      filters: {'动漫合集': [
        {key:'tid',name:'分类',value:[{n:'番剧',v:'番剧合集'}]},
        {key:'order',name:'排序',value:[{n:'最新',v:'pubdate'}]},
        {key:'duration',name:'时长',value:[{n:'长视频',v:'4'}]},
      ]},
    });
  }
  if (url.hostname === 'www.ikanbot.com') {
    const card = '<a href="/play/42"><img alt="影片" data-src="https://example.test/poster.jpg"></a>';
    if (url.pathname.startsWith('/hot/')) {
      const nav = '<li><a href="/hot/index-movie-热门.html">电影</a></li>' +
        '<li><a href="/hot/index-tv-热门.html">剧集</a></li>' +
        (url.pathname.startsWith('/hot/index-tv-') ? '<li><a href="/hot/index-tv-国产剧.html">国产剧</a></li>' : '');
      return new Response('<ul class="nav">' + nav + '</ul>' + card + '<a href="/hot/index-movie-热门-p-2.html">下一页</a>');
    }
    if (url.pathname === '/search') {
      if (url.searchParams.get('p') === '2') {
        assert.equal(url.searchParams.get('n'), 'cursor');
        return new Response(card);
      }
      return new Response(card + '<a href="/search?q=movie&amp;p=2&amp;n=cursor">下一页</a>');
    }
    if (url.pathname === '/api/getResN') {
      assert.equal(url.searchParams.get('videoId'), '42');
      if (mode === 'nolines') return Response.json({ state: 0, message: 'none' });
      return Response.json({ state: 1, data: { list: [
        { siteId: 60, id: 1, resData: JSON.stringify([{ flag: 'jsm3u8', url: '正片$https://media.example.test/ik/index.m3u8' }]) },
        { siteId: 36, id: 2, resData: JSON.stringify([{ flag: 'gsm3u8', url: '第1集$https://media.example.test/a.m3u8#第2集$https://media.example.test/b.m3u8' }]) },
      ] } });
    }
    assert.equal(url.pathname, '/play/42');
    if (mode === 'credits') return new Response('<div><h2 class="meta title">别名示例</h2><h3 class="meta">别名甲,别名乙</h3>' +
      '<h3 class="meta">2026</h3><h3 class="meta">中国</h3><h3 class="meta">导演甲/演员甲,演员乙</h3></div>');
    return new Response('<div><h2 class="meta title">影片详情</h2><h3 class="meta">2026</h3>' +
      '<h3 class="meta">演员信息</h3></div><input id="current_id" value="42"/><input id="mtype" value="1"/>' +
      '<ul id="lineContent"></ul><video id="ikanbot-player"></video>');
  }
  if (url.hostname === 'hanxiaoquan.com') {
    if (url.pathname === '/hot') return new Response('<article class="series-thumb"><a href="/hxqdramas/fixture"><img alt="测试剧" src="/poster.jpg"></a><h3>测试剧</h3></article>');
    assert.equal(url.pathname, '/hxqdramas/fixture');
    return new Response('<h1 class="series-title">测试剧</h1><div class="series-info-list">' +
      '<div class="info-content"><span class="info-title">上映日期：</span><span class="value">2025年1月</span></div></div>');
  }
  if (url.hostname === 'www.tuxiaobei.com') {
    assert.equal(url.pathname,'/gushi/zhuanti');
    return new Response('<a href="/gushi/zhuanti?id=90">故事专题</a>' +
      '<meta name="description" content="专题简介"><a href="/play/42">' +
      '<img src="https://resource-cdn.tuxiaobei.com/poster.jpg"><p class="tit">故事一</p></a>' +
      '<a href="/play/43"><p class="tit">故事二</p></a>');
  }
  if (url.hostname === 'shiniu.tuxiaobei.com') {
    assert.equal(url.pathname,'/play/42');
    return new Response('<div><h1>故事一</h1>/故事</div>' +
      '<mip-search-video video-src="https://resource-cdn.tuxiaobei.com/fixture.mp4"></mip-search-video>');
  }
  if (url.hostname === 'hongguoduanju.com') {
    const structured = data => `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
    switch (url.pathname) {
      case '/category/comic-drama':
        return new Response('<a href="/category/comic-drama/fantasy">玄幻</a>');
      case '/category/comic-drama/fantasy':
        return new Response('<a href="/detail?series_id=6888888888888888888"><img alt="测试漫剧" src="https://example.test/art.jpg"></a>');
      case '/rank/hot-comic-drama':
        return new Response(structured({'@type':'ItemList',itemListElement:[
          {url:'/detail?series_id=6888888888888888888',name:'测试漫剧',image:'https://example.test/art.jpg'},
        ]}) + '<a href="/rank/hot-comic-drama?page=2">下一页</a>');
      case '/detail':
        assert.equal(url.searchParams.get('series_id'),'6888888888888888888');
        return new Response(structured({'@graph':[{
          '@type':'TVSeason',name:'测试漫剧',numberOfEpisodes:10,episode:[
            {episodeNumber:2,url:'/player/6888888888888888888/second'},
            {episodeNumber:1,url:'/player/6888888888888888888'},
            {episodeNumber:3,url:'https://example.test/player/6888888888888888888'},
          ],
        }]}));
      case '/player/6888888888888888888':
        return new Response('<video src="/video/public/fixture/360p.mp4"></video>');
      case '/player/6888888888888888888/second':
        return new Response('<video></video>');
      default:
        throw new Error('unexpected public Hongguo URL');
    }
  }
  if (url.hostname === 'www.kuaikaw.cn') {
    if (url.pathname === '/seo/video/6007') {
      assert.equal(init?.method, 'POST');
      const body = JSON.parse(String(init.body));
      assert.deepEqual(body, {sourceType:1, keyword:'镜子', index:1});
      return Response.json({retCode:0, data:{totalSize:11, bookList:[{bookId:'123',bookName:'免费漫剧',coverWap:'https://example.test/hema.jpg'}]}});
    }
    const bookInfoVo = {bookId:123,bookName:'免费漫剧',totalChapterNum:3,introduction:'简介'};
    const chapterList = [
      {chapterId:4,chapterName:'第一集',isCharge:'0',chapterVideoVo:{mp4:'https://dzzt-video.cbread.cn/demo.mp4'}},
      {chapterId:5,chapterName:'第二集',isCharge:0,chapterVideoVo:{m3u8:'https://dzzt-video.cbread.cn/demo.m3u8'}},
      {chapterId:6,chapterName:'第三集',isCharge:'1',chapterVideoVo:{mp4:'https://dzzt-video.cbread.cn/paid.mp4'}},
    ];
    let pageProps;
    if (url.pathname === '/browse') {
      pageProps = {typeThreeList:[{name:'2D漫',typeThreeIds:[12,34]},{name:'短剧',typeThreeIds:[56]}]};
    } else if (url.pathname === '/browse/12-34/2') {
      pageProps = {page:2,pages:3,bookList:[bookInfoVo]};
    } else {
      assert.match(url.pathname,/^\/(?:drama\/123|episode\/123\/[456])$/);
      pageProps = {bookInfoVo,chapterList};
    }
    return new Response(`<script id="__NEXT_DATA__" type="application/json">${JSON.stringify({props:{pageProps}})}</script>`);
  }
  if (url.hostname === 'm.douban.com') {
    assert.equal(url.searchParams.get('start'),'0');
    assert.equal(url.searchParams.get('count'),'20');
    return new Response(process.argv[3] ? fs.readFileSync(process.argv[3]) : JSON.stringify({
      total:100,subject_collection_items:[{id:'11',title:'测试影片',year:2026,card_subtitle:'简介'}],
    }));
  }
  assert.equal(url.hostname,'api.bilibili.com');
  publicCalls++;
  if (mode === 'blocked') return new Response('',{status:412, headers:{'Retry-After':'80'}});
  let data;
  switch(url.pathname) {
    case '/x/web-interface/popular':
      assert.equal(url.searchParams.get('pn'),'1');
      assert.equal(url.searchParams.get('ps'),'20');
      data={list:[{bvid:'BVtest1',title:'热门影片',owner:{name:'作者'}}],no_more:false};break;
    case '/x/web-interface/search/type':
      if (url.searchParams.get('search_type') === 'media_ft') {
        data={result:[{season_id:33626,title:'<em>远程</em>长剧'}],numPages:1};break;
      }
      if (mode === 'filtered') {
        assert.equal(url.searchParams.get('keyword'),'番剧合集');
        assert.equal(url.searchParams.get('order'),'pubdate');
        assert.equal(url.searchParams.get('duration'),'4');
        assert.equal(url.searchParams.get('page'),'2');
      }
      data={result:[{bvid:'BVtest1',title:'<em>测试</em>影片',pic:'//example.test/poster.jpg'}],numPages:3};break;
    case '/pgc/season/index/result':
      assert.equal(url.searchParams.get('season_type'),'5');
      assert.equal(url.searchParams.get('page'),'2');
      assert.equal(url.searchParams.get('order'),'4');
      assert.equal(url.searchParams.get('season_status'),'1');
      data={has_next:1,list:[{season_id:33626,title:'测试长剧',index_show:'全84集'}]};break;
    case '/pgc/view/web/season':
      assert.equal(url.searchParams.get('season_id'),'33626');
      return Response.json({code:0,result:{title:'测试长剧',evaluate:'剧情简介',publish:{pub_time:'1994-01-01'},episodes:[
        {id:101,title:'1',long_title:'开篇',status:2,rights:{area_limit:0}},
        {id:102,title:'2',status:2,rights:{area_limit:0}},
        {id:103,title:'3',status:13,rights:{area_limit:0}},
        {id:104,title:'4',status:2,rights:{area_limit:1}},
      ]}});
    case '/x/web-interface/view':
      data={pages:[{cid:123,part:'上'},{cid:124,part:'下'}]};break;
    case '/pgc/player/web/playurl':
      assert.equal(url.searchParams.get('ep_id'),'102');
      data={durl:[{url:'https://example.test/episode2.mp4'}],is_drm:0,is_preview:0};break;
    case '/x/player/playurl':
      assert.equal(url.searchParams.get('cid'),'124');
      data={durl:[{url:'https://example.test/movie.mp4'}]};break;
    default: throw Error('unhandled test path');
  }
  return new Response(JSON.stringify({code:0,data}));
};
async function main() {
  const parsed=await fetchAndParseTvBoxConfig('https://config.example.test/config.json');
  const records=parsed.sites.map((site,index)=>({
    id:index+1,site_type:site.siteType,site_key:site.siteKey,api_kind:site.apiKind,api:site.api,
    searchable:Number(site.searchable),raw_json:JSON.stringify(site.raw),ext_json:JSON.stringify(site.ext),
  }));
  const counts={};
  for (const source of records) {
    const caps=cspAdapter.getCapabilities(source);
    for (const [key,value] of Object.entries(caps)) {
      const status=key+'-'+value.status;
      counts[status]=(counts[status]||0)+1;
    }
  }
  const douban=records.find(site=>site.api==='csp_NewDouBanGuard');
  const korean={...douban,api:'csp_WexAiHanXiaoQuanGuard',site_key:'WexHanXiaoQuan',ext_json:'null',
    raw_json:JSON.stringify({jar:'https://example.test/plugin.jar'})};
  setCspJvmModuleLoader(() => ({
    supportsBundledPlugin: name => name === 'com.github.catvod.spider.WexAiHanXiaoQuanGuard',
    invokeBundledPlugin: async () => { throw new Error('An unconfigured Korean source must not invoke its plugin'); },
  }));
  assert.equal(cspAdapter.getCapabilities({...korean,csp_route:'jvm'}).playback.status,'supported');
  const koreanPage=await cspAdapter.getCatalog(korean,{categoryId:'hot'});
  assert.equal(koreanPage.items[0].sourceKey,'WexHanXiaoQuan');
  assert.equal(koreanPage.items[0].posterUrl,'https://hanxiaoquan.com/poster.jpg');
  assert.equal(koreanPage.hasMore,false);
  assert.deepEqual((await cspAdapter.getCatalog(korean,{categoryId:'hot',page:2})).items,[]);
  const koreanDetail=await cspAdapter.getDetail(korean,koreanPage.items[0]);
  assert.equal(koreanDetail.year,'2025');
  assert.deepEqual(koreanDetail.episodes,[]);
  assert.equal(cspAdapter.getCapabilities(korean).playback.status,'unsupported');
  await assert.rejects(cspAdapter.getDetail(korean,{...koreanPage.items[0],id:'../hot'}),/无效/);
  setCspJvmModuleLoader(() => undefined);
  const babybus = {...korean,api:'csp_ChildrenAiBaoBaoGuard',site_key:'ChildrenAiBaoBao'};
  const babybusAlbums = await cspAdapter.getCatalog(babybus,{categoryId:'animation'});
  assert.equal(babybusAlbums.items[0].title,'测试动画');
  assert.equal((await cspAdapter.search(babybus,{keyword:'伙伴'})).items[0].id,babybusAlbums.items[0].id);
  const babybusDetail = await cspAdapter.getDetail(babybus,babybusAlbums.items[0]);
  assert.equal(babybusDetail.officialWatchUrl,'https://cn.babybus.com/product/video');
  assert.deepEqual(babybusDetail.episodes,[]);
  const qingting = {...korean,api:'csp_MusicAiQingTingGuard',site_key:'MusicAiQingTing'};
  const audio = await cspAdapter.getCatalog(qingting,{categoryId:'531'});
  assert.equal(audio.items[0].title,'历史故事');
  assert.equal((await cspAdapter.search(qingting,{keyword:'历史'})).items.length,1);
  assert.equal((await cspAdapter.getDetail(qingting,audio.items[0])).officialWatchUrl,'https://www.qtfm.cn/channels/42/');
  const result=await cspAdapter.getCatalog(douban,{});
  assert.ok(result.items.length>0);
  assert.equal((await cspAdapter.getDetail(douban,result.items[0])).episodes.length,0);
  assert.equal(cspAdapter.getCapabilities(douban).playback.status,'unsupported');
  const bili=records.find(site=>site.api==='csp_BiliYsGuard');
  if (!process.argv[2]) {
    assert.deepEqual(await cspAdapter.getCategories(bili), [{id:'动漫合集',name:'动漫'}]);
    assert.deepEqual((await cspAdapter.getFilters(bili,'动漫合集')).map(group=>group.id), ['tid','order','duration']);
    mode='filtered';
    await cspAdapter.getCatalog(bili,{categoryId:'动漫合集',page:2,filters:{tid:'番剧合集',order:'pubdate',duration:'4'}});
  }
  mode='blocked';
  await assert.rejects(cspAdapter.getCatalog(bili,{}),/412/);
  mode='fixture';
  const before = publicCalls;
  await assert.rejects(cspAdapter.search(bili,{keyword:'测试'}),/HTTP 412/);
  assert.equal(publicCalls,before);
  const now = Date.now;
  Date.now = () => now() + 70000;
  await assert.rejects(cspAdapter.search(bili,{keyword:'测试'}),/HTTP 412/);
  Date.now = () => now() + 81000;
  const [found, mirrored] = await Promise.all([bili,{...bili,id:991}].map(s=>cspAdapter.search(s,{keyword:'测试'})));
  assert.equal(publicCalls,before+1);
  assert.equal(mirrored.items[0].sourceId,991);
  await cspAdapter.search(bili,{keyword:'测试'});
  assert.equal(publicCalls,before+1);
  assert.equal(found.items[0].title,'测试影片');
  assert.equal(found.hasMore,true);
  const detail=await cspAdapter.getDetail(bili,found.items[0]);
  const playback=await cspAdapter.getPlayback(bili,detail.episodes[1]);
  assert.equal(playback.url,'https://example.test/movie.mp4');
  assert.equal(playback.headers.Referer,'https://www.bilibili.com/');
  const biliPopular = {...bili,id:100,ext_json:null};
  assert.deepEqual(await cspAdapter.getCategories(biliPopular), [
    {id:'bili-popular',name:'热门'}, {id:'bili-tv',name:'电视剧'},
    {id:'bili-movies',name:'电影'}, {id:'bili-documentaries',name:'纪录片'},
  ]);
  const popular = await cspAdapter.getCatalog(biliPopular,{});
  assert.equal(popular.hasMore,true);
  assert.equal(popular.items[0].remarks,'作者');
  const general = { ...biliPopular, site_key: 'bilibili', api: 'csp_BiliGuard',
    ext_json: '{"json":"https://topics.example.test/bili.json"}' };
  for (const source of [biliPopular, general]) {
    const categories = await cspAdapter.getCategories(source);
    assert.ok(categories.some(category => category.id === 'bili-tv'));
    const filters = await cspAdapter.getFilters(source, 'bili-tv');
    assert.ok(filters.some(filter => filter.options.some(option => option.value === '4')));
    assert.ok(filters.some(filter => filter.id === 'season_status' && filter.options.some(option => option.label === '免费')));
    const seasons = await cspAdapter.getCatalog(source, { categoryKey:'series', page:2, filters:{order:'4',season_status:'1'} });
    assert.equal(seasons.items[0].id,'ss33626');
    assert.equal(seasons.hasMore,true);
    const prior = publicCalls;
    assert.equal((await cspAdapter.search(source,{keyword:'测试长剧'})).items[0].id,'ss33626');
    assert.equal(publicCalls,prior);
    assert.equal((await cspAdapter.search(source,{keyword:'远程长剧'})).items[0].title,'远程长剧');
    const detail = await cspAdapter.getDetail(source, seasons.items[0]);
    assert.equal(detail.year,'1994');
    assert.equal(detail.overview,'剧情简介');
    assert.deepEqual(detail.episodes.map(episode => episode.id),['ep101','ep102']);
    assert.deepEqual(await cspAdapter.getPlayback(source,detail.episodes[1]), {
      url:'https://example.test/episode2.mp4',headers:{Referer:'https://www.bilibili.com/'},
    });
    await assert.rejects(cspAdapter.getPlayback(source, {
      ...detail.episodes[1],url:'https://test.example/bangumi/play/ep102',
    }), /无效/);
  }
  Date.now = now;
  const ikan = records.find(site => site.api === 'csp_WexAiIkanBotGuard');
  if (ikan) {
    const categories = await cspAdapter.getCategories(ikan);
    assert.deepEqual(categories, [
      {id:'/hot/index-movie-热门.html',name:'电影'},
      {id:'/hot/index-tv-热门.html',name:'剧集'},
      {id:'/hot/index-tv-国产剧.html',name:'剧集 · 国产剧'},
    ]);
    const catalog = await cspAdapter.getCatalog(ikan, {categoryId:categories[0].id});
    assert.equal(catalog.hasMore, true);
    assert.equal(catalog.items[0].posterUrl, 'https://example.test/poster.jpg');
    assert.equal((await cspAdapter.search(ikan, {keyword:'movie'})).hasMore, true);
    assert.equal((await cspAdapter.search(ikan, {keyword:'movie',page:2})).hasMore, false);
    const movie = await cspAdapter.getDetail(ikan, catalog.items[0]);
    assert.equal(movie.title, '影片详情');
    assert.equal(movie.year, '2026');
    assert.equal(movie.overview, '演员信息');
    mode = 'credits';
    const credits = await cspAdapter.getDetail(ikan, catalog.items[0]);
    assert.deepEqual(credits.aliases,['别名甲','别名乙']);
    assert.equal(credits.region,'中国');
    assert.deepEqual(credits.directors,['导演甲']);
    assert.deepEqual(credits.actors,['演员甲','演员乙']);
    mode = 'fixture';
    assert.equal(cspAdapter.getCapabilities(ikan).playback.status, 'supported');
    assert.deepEqual(movie.episodes.map(episode => [episode.name, episode.url, episode.lineName]), [
      ['正片', 'https://media.example.test/ik/index.m3u8', 'jsm3u8'],
      ['第1集', 'https://media.example.test/a.m3u8', 'gsm3u8'],
      ['第2集', 'https://media.example.test/b.m3u8', 'gsm3u8'],
    ]);
    assert.equal(new Set(movie.episodes.map(episode => episode.lineId)).size, 2);
    assert.equal(movie.webPlaylist, undefined);
    assert.deepEqual(await cspAdapter.getPlayback(ikan, movie.episodes[0]), {
      url: 'https://media.example.test/ik/index.m3u8', headers: { Referer: 'https://www.ikanbot.com/' },
    });
    mode = 'nolines';
    const fallback = await cspAdapter.getDetail(ikan, catalog.items[0]);
    assert.deepEqual(fallback.episodes, []);
    assert.equal(fallback.webPlaylist?.url, 'https://www.ikanbot.com/play/42');
    assert.deepEqual(await cspAdapter.getPlayback(ikan, fallback.webPlaylist), {
      kind: 'web-page', url: 'https://www.ikanbot.com/play/42',
    });
    await assert.rejects(cspAdapter.getPlayback(ikan, { ...fallback.webPlaylist, url: 'https://example.test/play/42' }), /无效/);
    mode = 'fixture';
  }
  const stories = records.find(site => site.api === 'csp_ChildrenAiTuTuGuard');
  if (stories && !process.argv[2]) {
    assert.deepEqual(await cspAdapter.getCategories(stories), [{id:'90',name:'故事专题'}]);
    const catalog = await cspAdapter.getCatalog(stories,{});
    const detail = await cspAdapter.getDetail(stories,catalog.items[0]);
    assert.deepEqual(detail.episodes.map(episode => episode.id), ['42','43']);
    const select = await cspAdapter.getPlayback(stories,detail.episodes[0]);
    assert.equal(select.url,'https://resource-cdn.tuxiaobei.com/fixture.mp4');
    assert.equal(select.headers.Referer,'https://shiniu.tuxiaobei.com/play/42');
    assert.equal((await cspAdapter.search(stories,{keyword:'故事二'})).items[0].id,'43');
  }
  const hongguo = records.find(site => site.api === 'csp_ManJuAiHongGuoGuard');
  if (hongguo && !process.argv[2]) {
    const categories = await cspAdapter.getCategories(hongguo);
    assert.equal(categories[1].name, '玄幻');
    assert.equal((await cspAdapter.getCatalog(hongguo,{categoryId:categories[1].id})).items.length,1);
    const list = await cspAdapter.getCatalog(hongguo,{});
    assert.equal(list.hasMore,true);
    const detail = await cspAdapter.getDetail(hongguo,list.items[0]);
    assert.deepEqual(detail.episodes.map(episode=>episode.id),['1','2']);
    assert.match(detail.overview,/共 10 集/);
    const playing = await cspAdapter.getPlayback(hongguo,detail.episodes[0]);
    assert.equal(playing.url,'https://hongguoduanju.com/video/public/fixture/360p.mp4');
    await assert.rejects(cspAdapter.getPlayback(hongguo,detail.episodes[1]),/没有公开 MP4 地址/);
  }
  const hema = records.find(site => site.api === 'csp_ManJuAiHeMaGuard');
  if (hema && !process.argv[2]) {
    const categories = await cspAdapter.getCategories(hema);
    assert.deepEqual(categories,[{id:'12-34',name:'2D漫'}]);
    const list = await cspAdapter.getCatalog(hema,{categoryId:'12-34',page:2});
    assert.equal(list.page,2);
    assert.equal(list.hasMore,true);
    const detail = await cspAdapter.getDetail(hema,list.items[0]);
    assert.deepEqual(detail.episodes.map(episode=>episode.id),['4','5']);
    assert.match(detail.overview,/公开免费 2 集/);
    assert.equal((await cspAdapter.getPlayback(hema,detail.episodes[0])).url,'https://dzzt-video.cbread.cn/demo.mp4');
    assert.equal((await cspAdapter.getPlayback(hema,detail.episodes[1])).url,'https://dzzt-video.cbread.cn/demo.m3u8');
    await assert.rejects(cspAdapter.getPlayback(hema,{id:'6',url:'/episode/123/6'}),/未在河马官网免费开放/);
    assert.equal(cspAdapter.getCapabilities(hema).search.status,'supported');
    const found = await cspAdapter.search(hema,{keyword:'镜子',page:1});
    assert.equal(found.items[0].id,'123');
    assert.equal(found.items[0].posterUrl,'https://example.test/hema.jpg');
    assert.equal(found.hasMore,true);
  }
  const cctvConfig = await fetchAndParseTvBoxConfig(cctvDramaUrl);
  const [drama] = cctvConfig.sites;
  assert.equal(drama.api,cctvDramaApi);
  const cctv = {
    id:112,site_type:drama.siteType,site_key:drama.siteKey,api_kind:drama.apiKind,api:drama.api,
    searchable:Number(drama.searchable),raw_json:JSON.stringify(drama.raw),ext_json:JSON.stringify(drama.ext),
  };
  const cctvCategories = await cspAdapter.getCategories(cctv);
  const cctvList = await cspAdapter.getCatalog(cctv,{categoryId:cctvCategories[0].id});
  assert.equal(cctvList.items[0].title,'测试长剧');
  const ranked = await cspAdapter.getCatalog(cctv,{categoryId:cctvCategories.at(-1).id});
  assert.equal(ranked.items[0].title,'热榜长剧');
  assert.equal((await cspAdapter.search(cctv,{keyword:'热榜'})).items[0].id,'VIDA43');
  assert.equal((await cspAdapter.search(cctv,{keyword:'长剧'})).items[0].id,'VIDA42');
  const cctvDetail = await cspAdapter.getDetail(cctv,cctvList.items[0]);
  assert.deepEqual(cctvDetail.episodes.map(episode=>episode.id),['VIDE1','VIDE2']);
  const hls = await cspAdapter.getPlayback(cctv,cctvDetail.episodes[0]);
  assert.equal(hls.url,'https://cdn.example.test/master.m3u8');
  assert.equal(hls.headers.Referer,'https://tv.cctv.com/2010/01/02/VIDE1.shtml');
  await assert.rejects(cspAdapter.getPlayback(cctv,cctvDetail.episodes[1]),/公开完整播放线路/);
  const [librarySite] = (await fetchAndParseTvBoxConfig(cctvLibraryUrl)).sites;
  assert.equal(librarySite.api,cctvLibraryApi);
  const library = {...cctv,id:113,api:librarySite.api,searchable:0};
  const libraryCategories = await cspAdapter.getCategories(library);
  assert.deepEqual(libraryCategories,[{id:'all',name:'全部'},{id:'港澳台',name:'港澳台'}]);
  assert.deepEqual((await cspAdapter.getFilters(library,'港澳台')).map(group=>group.id),['genre','year']);
  const libraryList = await cspAdapter.getCatalog(library,{categoryId:'港澳台',page:2,filters:{genre:'历史',year:'2026'}});
  assert.equal(libraryList.hasMore,true);
  assert.equal(libraryList.items[0].year,'2026');
  const libraryDetail = await cspAdapter.getDetail(library,libraryList.items[0]);
  assert.equal(libraryDetail.episodes.length,2);
  assert.equal((await cspAdapter.getPlayback(library,libraryDetail.episodes[0])).url,hls.url);
  console.log('CSP 测试通过', {sites:records.length, uniqueClasses:new Set(records.map(site=>site.api)).size,
    ...counts,doubanItems:result.items.length,bili:'fixture'});
}
main().catch(error=>{console.error(error);process.exitCode=1;});
