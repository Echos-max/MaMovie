const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const ts = require('typescript');

require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(
  fs.readFileSync(filename, 'utf8'),
  { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } },
).outputText, filename);

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

const originalLoad = Module._load;
let sources = [];
let requests = new Map();
Module._load = function (request, parent, isMain) {
  if (request === './source-library') {
    return { listMovieSourcesWithCapability: async () => sources.map(source => ({ source })) };
  }
  if (request === './source-adapter-runtime') {
    return { getSourceCatalog: source => Promise.resolve(result(source.id)), searchSourceMovies: source => {
      const job = deferred();
      requests.set(source.id, job);
      return job.promise;
    } };
  }
  return originalLoad.call(this, request, parent, isMain);
};
const { HomeCatalog } = require('../src/services/home-catalog.ts');
const { loadMovieCatalogBySource, searchMoviesAcrossSources } = require('../src/services/movie-data.ts');
const { groupMovieSources, parseWorkTitle, readMovieFields, movieAliasesFromRoute } = require('../src/services/movie-identity.ts');
const { episodeSeasons } = require('../src/services/episode-navigation.ts');
const { searchRows, mergeSearchPage } = require('../src/services/search-results.ts');
const { artworkBackgroundColor } = require('../src/services/artwork-color.ts');
const tick = () => new Promise(resolve => setImmediate(resolve));
const result = sourceId => ({ items: [{ id: 'movie', sourceId }], page: 1, hasMore: false });

async function main() {
  assert.equal(artworkBackgroundColor('00KH?W'), '#4d3018');
  assert.equal(artworkBackgroundColor('005jbF'), '#1e3251');
  assert.equal(artworkBackgroundColor('00!!!!'), null);
  assert.equal(artworkBackgroundColor(null), null);

  const catalog = new HomeCatalog();
  const library = [6,7,8].map(id=>({source:{id},capabilities:{catalog:{status:id===7?'pending':'supported'}}}));
  const session = catalog.begin(library,'version 1',false,1000);
  assert.deepEqual([...session.requested],[6,8]);
  const firstRows = await loadMovieCatalogBySource({}, { library, includeSource:s=>session.requested.has(s.id) });
  assert.deepEqual(firstRows.map(r=>r.source.id),[6,8]);
  session.record({...firstRows[1],items:[],error:'unavailable'},1000);
  session.record(firstRows[0],1000);
  assert.deepEqual(session.snapshot().map(r=>r.source.id),[6,8]);
  assert.equal(catalog.begin(library,'version 1',false,50000).requested.size,0);
  assert.deepEqual([...catalog.begin(library,'version 1',false,61001).requested],[8]);
  assert.equal(catalog.begin(library,'version 1',true,61001).requested.size,2);
  assert.equal(catalog.begin(library,'version 1',false,301001).requested.size,2);
  const changed = catalog.begin(library,'version 2',false,303000);
  session.record(firstRows[0],303010);
  assert.equal(changed.snapshot().length,0);
  const groups = groupMovieSources([
    { id:'1',sourceId:1,title:'作品Ａ',year:'2020' }, { id:'5',sourceId:2,title:' 作品A ',year:'2020' },
    { id:'6',sourceId:2,title:'作品A',year:'2021' }, { id:'7',sourceId:3,title:'作品A',year:null },
    { id:'1',sourceId:1,title:'作品Ａ',year:'2020' },
  ]);
  assert.equal(groups.length,1);
  assert.equal(groups[0].sourceCount,2);
  assert.deepEqual(groups[0].items.map(item=>item.id),['1','5']);
  const left = {source:{id:1,name:'甲'},items:[...Array(5)].map((_,index)=>({
    sourceId:1,id:String(index),title:index === 0 ? '目标剧 [4K]' : '其他剧'+index, year:'2020',
  })), page:1,hasMore:true,error:null};
  const right = {source:{id:2,name:'乙'},items:[
    {sourceId:2,id:'a',title:'目标剧',year:'2020'},
    {sourceId:2,id:'b',title:'目标剧',year:'2001'},
  ],page:1,hasMore:false,error:null};
  const all = searchRows([left,right],3,'目标剧',null);
  assert.deepEqual([all.total,all.count,all.merged],[7,6,1]);
  assert.deepEqual(all.rows.filter(row=>row.type==='grid').map(row=>row.movies.length),[3,1,1]);
  assert.equal(all.rows[0].group.sourceCount,2);
  assert.equal(new Set(all.rows.map(row=>row.key)).size,all.rows.length);
  assert.equal(searchRows([left,right],3,'目标剧',2).count,2);
  const failed = mergeSearchPage(left,{...left,items:[],page:2,error:'timeout'});
  assert.equal(failed.page,1);
  assert.equal(failed.items.length,5);
  assert.equal(searchRows([failed],3,'',null).failures,1);
  const repeat = mergeSearchPage(failed,{...left,page:2});
  assert.equal(repeat.hasMore,false);
  const extra = {...left.items[0],id:'6'};
  const next = mergeSearchPage(failed,{...left,page:2,items:[extra,extra,left.items[0]]});
  assert.equal(next.items.length,6);
  assert.equal(next.error,null);
  assert.equal(next.page,2);
  assert.equal(parseWorkTitle('Cars2').season,null);
  assert.equal(parseWorkTitle('剧名S02').season,2);
  assert.equal(parseWorkTitle('Test Season 3').season,3);
  assert.deepEqual(movieAliasesFromRoute('["原名","别名","别名"]'),['原名','别名']);
  assert.equal(movieAliasesFromRoute('["bad"'),undefined);
  assert.deepEqual(readMovieFields({vod_director:'甲/乙', vod_actor:['丙','<b>丁</b>'],vod_class:'冒险,悬疑',vod_score:8.5}),
    {directors:['甲','乙'],actors:['丙','丁'],genres:['冒险','悬疑'],rating:8.5});
  const episodes=episodeSeasons(['S01E01','S02E01','第二季 第2集下','花絮'].map(name=>({name})));
  assert.deepEqual(episodes.get(2).map(({label,index})=>[label,index]),[['1',1],['2下',2]]);

  const previousToken = process.env.EXPO_PUBLIC_TMDB_TOKEN;
  const previousFetch = global.fetch;
  process.env.EXPO_PUBLIC_TMDB_TOKEN = 'fixture-only';
  try {
    const { fetchVodArtwork, fetchVodMetadata, fetchVodSeason, matchEpisodeInfo, vodBackdropUrl } = require('../src/services/tmdb.ts');
    let ambiguity = false;
    const calls = [];
    global.fetch = async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin,'https://api.themoviedb.org');
      calls.push(url.pathname);
      assert.equal(init.headers.Authorization,'Bearer fixture-only');
      if (url.pathname.endsWith('/search/multi')) {
        if (['译名样本','其他片名'].includes(url.searchParams.get('query'))) {
          return Response.json({results:[{id:13,media_type:'movie',title:'Original Title',release_date:'2026-03-01'}]});
        }
        return Response.json({results:[
          {id:10,media_type:'movie',title:'同名片',release_date:'2000-01-01'},
          {id:11,media_type:'tv',name:'同名片',first_air_date:'2020-01-01',poster_path:'/series.jpg'},
          ...(ambiguity ? [{id:12,media_type:'movie',title:'同名片',release_date:'2020-02-01'}] : []),
        ]});
      }
      if (url.pathname === '/3/tv/11/season/2') return Response.json({episodes:[
        {season_number:1,episode_number:1,name:'首季'},
        {season_number:2,episode_number:1,name:'第二季开场'},
      ]});
      if (url.pathname === '/3/movie/13') return Response.json({
        backdrop_path:'/translated.jpg', alternative_titles:{titles:[{title:'译名样本'}]},
      });
      assert.equal(url.pathname,'/3/tv/11');
      assert.equal(url.searchParams.get('append_to_response'),'credits,images,alternative_titles');
      assert.equal(url.searchParams.get('include_image_language'),'zh,en,null');
      return Response.json({ overview:'测试剧集简介', backdrop_path:'/wide.jpg', poster_path:'/series.jpg', credits:{crew:[],cast:[]},
        seasons:[{season_number:2,air_date:'2024-02-01'}],
        images:{logos:[{file_path:'/en.png',iso_639_1:'en'},{file_path:'/zh.png',iso_639_1:'zh'}]} });
    };
    assert.equal((await fetchVodMetadata('同名片','2020')).overview,'测试剧集简介');
    ambiguity = true;
    await assert.rejects(fetchVodMetadata('同名片','2020'),/多个同名/);
    assert.deepEqual(calls,['/3/search/multi','/3/tv/11','/3/search/multi']);
    const second = await fetchVodMetadata('原名 第二季','2024',['同名片']);
    assert.equal(second.logoPath,'/zh.png');
    const season = await fetchVodSeason(second.id,2);
    assert.equal(season.length,1);
    assert.equal(matchEpisodeInfo('第1集',2,season).name,'第二季开场');
    assert.equal(matchEpisodeInfo('S01E01',2,season),undefined);
    await assert.rejects(fetchVodMetadata('同名片 第二季','2021'),/没有找到/);

    const signal = new AbortController().signal;
    assert.equal(await fetchVodArtwork({title:'同名片',year:'2020'},signal),'');
    assert.equal(await fetchVodArtwork({title:'没有匹配的作品'},signal),'');
    ambiguity = false;
    const checkStart = calls.length;
    const work = {title:'同名片',year:'2020',aliases:['原作别名']};
    // Use a fresh query for the positive match after the earlier ambiguous response was cached.
    const positive = {...work,title:'原作别名',aliases:['同名片']};
    const [artwork, repeatedArtwork, backdrop, detail] = await Promise.all([
      fetchVodArtwork(positive,signal), fetchVodArtwork(positive,signal),
      fetchVodArtwork(positive,signal,'backdrop'),
      fetchVodMetadata(positive.title,positive.year,positive.aliases,signal,true),
    ]);
    assert.equal(artwork,'https://image.tmdb.org/t/p/w342/series.jpg');
    assert.equal(repeatedArtwork,artwork);
    assert.equal(detail.id,11);
    assert.equal(backdrop,'https://image.tmdb.org/t/p/w780/wide.jpg');
    assert.equal(backdrop,vodBackdropUrl(detail));
    assert.equal(vodBackdropUrl({poster_path:'/series.jpg'}),'https://image.tmdb.org/t/p/w500/series.jpg');
    assert.deepEqual(calls.slice(checkStart),['/3/search/multi','/3/tv/11']);
    assert.equal(await fetchVodArtwork({title:'译名样本',year:'2026'},signal,'backdrop'),
      'https://image.tmdb.org/t/p/w780/translated.jpg');
    assert.equal(await fetchVodArtwork({title:'其他片名',year:'2026'},signal,'backdrop'),'');
  } finally {
    global.fetch = previousFetch;
    if (previousToken === undefined) delete process.env.EXPO_PUBLIC_TMDB_TOKEN;
    else process.env.EXPO_PUBLIC_TMDB_TOKEN = previousToken;
  }

  sources = Array.from({ length: 3 }, (_, index) => ({ id: index + 1 }));
  const early = deferred();
  const trailing = deferred();
  const search = searchMoviesAcrossSources({ keyword: '电影' }, {
    onProgress(sections) {
      const ids = sections.flatMap(section => section.items.map(item => item.sourceId));
      if (ids.length === 1) early.resolve(ids);
      if (ids.length === 2) trailing.resolve(ids);
    },
  });
  await tick();
  requests.get(3).resolve(result(3));
  assert.deepEqual(await early.promise, [3]);
  requests.get(2).resolve(result(2));
  const timeout = setTimeout(() => trailing.reject(new Error('Missing trailing progress')), 1_000);
  try {
    assert.deepEqual(await trailing.promise, [2, 3]);
  } finally {
    clearTimeout(timeout);
    requests.get(1).reject(new Error('源超时'));
  }
  const ordered = await search;
  assert.deepEqual(ordered.map(section => section.source.id), [1, 2, 3]);
  assert.equal(ordered[0].error, '请求超时');

  requests = new Map();
  sources = Array.from({ length: 12 }, (_, index) => ({ id: index + 1 }));
  let active = true;
  let progress = 0;
  const cancelled = searchMoviesAcrossSources({}, {
    active: () => active,
    onProgress: () => { progress += 1; },
  });
  await tick();
  assert.equal(requests.size, 6);
  active = false;
  for (const [id, job] of requests) job.resolve(result(id));
  await cancelled;
  assert.equal(requests.size, 6);
  assert.equal(progress, 0);
  console.log('跨源搜索分批返回、错误隔离和取消排队测试通过。');
}

main().catch(error => { console.error(error); process.exitCode = 1; })
  .finally(() => { Module._load = originalLoad; });
