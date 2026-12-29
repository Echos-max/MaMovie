const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  }}).outputText, filename);
const { cspAdapter } = require('../src/services/source-adapters/csp-adapter.ts');

const source = {
  id: 7, subscription_id: 4, site_key: 'long-series', site_type: 3, api_kind: 'csp-plugin',
  api: 'csp_Custom', searchable: 1, ext_json: JSON.stringify({ protocol: 'maccms-html', url: 'https://vod.example.test' }),
};
const card = '<a href="/voddetail/40.html" title="长剧" data-original="/cover.jpg"><span class="pic-text">全2集</span></a>';
const urls = [];
global.fetch = async input => {
  const url = new URL(input);
  urls.push(url);
  assert.ok(['vod.example.test', 'www.dbku.tv'].includes(url.host));
  if (url.pathname === '/') return new Response('<a href="/vodtype/2.html">连续剧</a><a href="/vodtype/21.html">短剧</a>');
  if (url.pathname === '/vodshow/2-----------.html') return new Response(
    card + '<a href="/vodshow/2--------2---.html">下一页</a>' +
    '<ul class="myui-screen__list"><li>年份</li><li><a href="/vodshow/2-----------.html">全部</a></li>' +
    '<li><a href="/vodshow/2-----------2026.html">2026</a></li></ul>');
  if (url.pathname === '/vodshow/2--------2---2026.html') return new Response(card);
  if (url.pathname === '/vodsearch/-------------.html') {
    assert.equal(url.searchParams.get('wd'), '长剧');
    return new Response(card + '<a rel="next" href="/vodsearch/long-page-2.html">下一页</a>');
  }
  if (url.pathname === '/vodsearch/long-page-2.html') return new Response(card);
  if (url.pathname === '/voddetail/40.html') return new Response('<h1>长剧</h1>' +
    '<meta name="description" content="简介"><div class="myui-content__detail"><a>2026</a></div>' +
    '<a href="#playlist1">主线</a><div id="playlist1"><ul class="myui-content__list">' +
    '<li><a href="/vodplay/40-1-2.html">第2集</a></li><li><a href="/vodplay/40-1-1.html">第1集</a></li>' +
    '<li><a href="/vodplay/41-1-1.html">其它片</a></li>' +
    '<li><a href="https://offsite.example.test/vodplay/40-1-3.html">外站</a></li></ul></div>');
  if (url.host === 'www.dbku.tv' && url.pathname.startsWith('/vodplay/')) {
    const media = 'https://media.example.test/' + url.pathname.split('/').pop().replace('.html','.m3u8') + '?token=x%2Fy';
    const encoded = Buffer.from(encodeURIComponent(media)).toString('base64');
    return new Response('<script>var player_data = '+JSON.stringify({url:encoded,encrypt:2,flag:'play'})+';</script>');
  }
  if (url.pathname === '/vodplay/40-1-1.html') return new Response(
    '<script>var player_aaaa={"url":"https://media.example.test/show.m3u8","encrypt":0};</script>');
  if (url.pathname === '/vodplay/40-1-2.html') return new Response(
    '<script>var player_aaaa={"url":"https://media.example.test/opaque.m3u8","encrypt":2};</script>');
  throw new Error('Unexpected request ' + input);
};

(async () => {
  assert.equal(cspAdapter.getCapabilities(source).playback.status, 'supported');
  assert.ok((await cspAdapter.getCategories(source)).some(category => category.id === '2'));
  const first = await cspAdapter.getCatalog(source, {});
  assert.equal(first.items[0].posterUrl, 'https://vod.example.test/cover.jpg');
  assert.equal(first.items[0].sourceId, source.id);
  assert.equal(first.hasMore, true);
  const [year] = await cspAdapter.getFilters(source, '2');
  assert.equal(year.options[1].value, '2026');
  assert.equal((await cspAdapter.getCatalog(source, { categoryId: '2', page: 2, filters: { 年份: '2026' } })).hasMore, false);
  assert.equal((await cspAdapter.search(source, { keyword: '长剧' })).hasMore, true);
  assert.equal((await cspAdapter.search(source, { keyword: '长剧', page: 2 })).hasMore, false);
  const detail = await cspAdapter.getDetail(source, first.items[0]);
  assert.equal(detail.overview, '简介');
  assert.equal(detail.year, '2026');
  assert.deepEqual(detail.episodes.map(ep => ep.name), ['第1集', '第2集']);
  assert.equal(detail.episodes[0].lineName, '主线');
  assert.deepEqual(await cspAdapter.getPlayback(source, detail.episodes[0]), {
    url: 'https://media.example.test/show.m3u8', headers: { Referer: 'https://vod.example.test/vodplay/40-1-1.html' },
  });
  await assert.rejects(cspAdapter.getPlayback(source, detail.episodes[1]), /没有公布/);
  await assert.rejects(cspAdapter.getPlayback(source, { ...detail.episodes[0], url: 'https://offsite.example.test/vodplay/40-1-1.html' }), /无效/);

  const configuredWeb = { ...source, ext_json: JSON.stringify({
    protocol: 'maccms-html', url: 'https://vod.example.test', playback: 'web-page',
  }) };
  assert.deepEqual(await cspAdapter.getPlayback(configuredWeb, detail.episodes[0]), {
    url:'https://media.example.test/show.m3u8', headers:{Referer:'https://vod.example.test/vodplay/40-1-1.html'},
  });

  const duboku = { ...source, api: 'csp_WexAiDuBoKuGuard', site_key: 'WexAiDuBoKu', ext_json: null };
  assert.deepEqual(await cspAdapter.getCategories(duboku), [{ id: '2', name: '连续剧' }]);
  assert.equal(cspAdapter.getCapabilities(duboku).playback.status, 'supported');
  const dubbedItems = await cspAdapter.getCatalog(duboku, {});
  assert.equal(dubbedItems.items[0].detailUrl, 'https://www.dbku.tv/voddetail/40.html');
  assert.equal(dubbedItems.items[0].sourceKey, 'WexAiDuBoKu');
  const dubbed = await cspAdapter.getDetail(duboku, dubbedItems.items[0]);
  for (const [index, episode] of dubbed.episodes.entries()) {
    const result = await cspAdapter.getPlayback(duboku,episode);
    assert.notEqual(result.kind,'web-page');
    assert.equal(result.url,'https://media.example.test/40-1-'+(index+1)+'.m3u8?token=x%2Fy');
    assert.equal(result.headers.Referer,episode.url);
  }
  const count = urls.length;
  await assert.rejects(cspAdapter.getPlayback(duboku, { ...dubbed.episodes[0], url: dubbed.episodes[1].url }), /无效/);
  await assert.rejects(cspAdapter.getPlayback(duboku, { ...dubbed.episodes[0], url: 'https://offsite.example.test/vodplay/40-1-1.html' }), /无效/);
  assert.equal(urls.length, count);
  const alternate = {...source,id:19};
  let visits = 0;
  global.fetch = async input => {
    const url = new URL(input);
    assert.equal(url.host,'vod.example.test');
    const tile = '<a href="/detail/92.html" title="第二种模板"><img data-src="/cover.jpg"></a>';
    if(url.pathname==='/') {
      visits++;
      return new Response('<a href="/type/6.html">连续剧</a><a href="/show/9-----------.html">电影</a>' +
        '<form action="/search.html" method="GET"><input name="wd"></form>');
    }
    if(url.pathname==='/type/6.html') return new Response(tile+'<a href="/type/6-2.html">下一页</a>');
    if(url.pathname==='/type/6-2.html' || url.pathname==='/show/9-----------.html') return new Response(tile);
    if(url.pathname==='/search.html') {
      assert.equal(url.searchParams.get('wd'),'第二');
      return new Response(tile+'<a href="/search.html?wd=other">下一页</a>');
    }
    if(url.pathname==='/detail/92.html') return new Response('<h1>第二种模板</h1><ul class="stui-content__playlist">'+
      '<a href="/play/92-2-4.html">第4集</a><a href="/play/92-1-2.html">第2集</a>'+
      '<a href="/play/92-1-1.html">第1集</a><a href="/play/93-1-3.html">推荐</a>'+
      '<a href="https://outside.example/play/92-1-3.html">外站</a></ul>');
    if(url.pathname==='/play/92-1-2.html') return new Response('<video><source src="/show/episode-2.mp4"></video>');
    assert.fail('未识别的同站请求 ' + url.pathname);
  };
  const [menu,results] = await Promise.all([cspAdapter.getCategories(alternate),cspAdapter.search(alternate,{keyword:'第二'})]);
  assert.equal(visits,1);
  assert.deepEqual(menu.map(c=>c.id),['6','9']);
  assert.equal(results.hasMore,false);
  const short = await cspAdapter.getCatalog(alternate,{categoryId:'6'});
  assert.equal(short.hasMore,true);
  assert.equal((await cspAdapter.getCatalog(alternate,{categoryId:'6',page:2})).hasMore,false);
  assert.equal((await cspAdapter.getCatalog(alternate,{categoryId:'9'})).items[0].id,'92');
  const alternateDetail = await cspAdapter.getDetail(alternate,{...short.items[0],detailUrl:'https://outside.example/detail/92.html'});
  assert.deepEqual(alternateDetail.episodes.map(e=>e.id),['92-1-1','92-1-2','92-2-4']);
  assert.equal((await cspAdapter.getPlayback(alternate,alternateDetail.episodes[1])).url,'https://vod.example.test/show/episode-2.mp4');
  global.fetch = async input => {
    const url = new URL(input);
    if (url.pathname === '/type/6.html') return new Response('<a href="/detail/id/92.html" title="长剧"></a>');
    if (url.pathname === '/detail/id/92.html') return new Response('<h1>长剧</h1>' +
      '<a href="/play/id/92/sid/1/nid/2.html">第2集</a><a href="/play/92-1-2.html">同一集</a>' +
      '<a href="/play/id/93/sid/1/nid/1.html">其他剧</a><a href="/play/id/92/sid/1/nid/1.html">第1集</a>');
    const selected = /^\/play\/id\/92\/sid\/1\/nid\/([12])\.html$/.exec(url.pathname);
    assert.ok(selected);
    const declaration = { url: '/media/' + selected[1] + '.m3u8', meta: { title: '嵌套 }; "标题"' } };
    return new Response('<script>var player_fixture = ' + JSON.stringify(declaration, null, 2) +
      '; throw new Error("网页脚本不得执行");</script>');
  };
  const namedRoutes = await cspAdapter.getCatalog(alternate,{categoryId:'6'});
  const namedDetail = await cspAdapter.getDetail(alternate,namedRoutes.items[0]);
  assert.deepEqual(namedDetail.episodes.map(e => e.id), ['92-1-1','92-1-2']);
  for (const [index, episode] of namedDetail.episodes.entries()) {
    assert.deepEqual(await cspAdapter.getPlayback(alternate,episode), {
      url:'https://vod.example.test/media/' + (index+1) + '.m3u8',headers:{Referer:episode.url},
    });
  }
  const legacy={...source,id:30,api:'csp_WexAiBoBoGuard',ext_json:JSON.stringify({defaultHost:'https://legacy.example.test/'})};
  const media='第1集$https://cdn.example.test/movie1.mp4#第2集$https://cdn.example.test/movie2.m3u8$$$正片$https://cdn.example.test/other.mp4';
  global.fetch=async input=>{
    const u=new URL(input);
    assert.equal(u.host,'legacy.example.test');
    if(u.search.startsWith('?m=vod-list-id-2-pg-1')||u.search.startsWith('?m=vod-search-pg-1-wd-'))
      return new Response('<a href="/index.php?m=vod-detail-id-91.html" title="剧集"><img data-src="/pic.jpg"></a>');
    assert.equal(u.search,'?m=vod-detail-id-91.html');
    return new Response('<h1>剧集</h1><script>var mac_from="普通$$$高清";var mac_url=unescape("'+encodeURIComponent(media)+'");</script>');
  };
  const cards=await cspAdapter.getCatalog(legacy,{categoryId:'2'});
  assert.equal(cards.items.length,1);
  assert.equal((await cspAdapter.search(legacy,{keyword:'剧集'})).items[0].id,'91');
  const full=await cspAdapter.getDetail(legacy,cards.items[0]);
  assert.deepEqual(full.episodes.map(e=>e.name),['第1集','第2集','正片']);
  assert.equal(full.episodes[2].lineName,'高清');
  assert.equal((await cspAdapter.getPlayback(legacy,full.episodes[1])).url,'https://cdn.example.test/movie2.m3u8');
  console.log('新旧 MacCMS 网页片源测试通过');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});

