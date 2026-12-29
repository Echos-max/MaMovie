// Opt-in smoke check. Reads public pages and HLS playlists, never stores streams or loads third-party plugins.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const ts = require('typescript');
require.extensions['.ts'] = (module, filename) => module._compile(
  ts.transpileModule(fs.readFileSync(filename,'utf8'),{compilerOptions:{
    module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,
  }}).outputText,filename);
const { fetchAndParseTvBoxConfig, parseLocalTvBoxConfig } = require('../src/services/subscription-parser.ts');
const { cspAdapter } = require('../src/services/source-adapters/csp-adapter.ts');

async function checkHls(url, headers, depth = 0) {
  const u = new URL(url);
  assert.match(u.protocol,/^https:$/);
  assert.match(u.hostname,/^(?:play\.modujx[0-9]+\.com|vid\.dbokutv\.com)$/);
  const response = await fetch(url,{headers,signal:AbortSignal.timeout(16000),redirect:'error'});
  assert.equal(response.status,200);
  assert(Number(response.headers.get('content-length')) < 1024*1024);
  const manifest = await response.text();
  assert.match(manifest,/^#EXTM3U/);
  const firstVariant = manifest.match(/#EXT-X-STREAM-INF:[^\n]*\n([^#\n]+)/)?.[1];
  if (firstVariant && depth < 2) return checkHls(new URL(firstVariant.trim(),u).href,headers,depth+1);
  const segments = (manifest.match(/^#EXTINF:/gm)??[]).length;
  assert(segments > 0);
  if (u.hostname === 'vid.dbokutv.com') {
    const first = manifest.split(/\r?\n/).find(line => line.trim() && !line.startsWith('#'));
    const segment = new URL(first,u);
    assert.equal(segment.protocol,'https:');
    assert.equal(segment.hostname,u.hostname);
    const result = await fetch(segment,{method:'HEAD',headers,signal:AbortSignal.timeout(12000),redirect:'error'});
    assert.ok(result.ok,'segment HEAD '+result.status);
    assert.doesNotMatch(result.headers.get('content-type') || '',/text\/html/);
    return {levels:depth+1,segments,segmentHead:result.status,contentType:result.headers.get('content-type')};
  }
  return {levels:depth+1,segments};
}

async function checkSite(source) {
  const categories = await cspAdapter.getCategories(source);
  assert(categories.length);
  const preferred = process.env.MARCO_SERIES_ONLY === '1'
    ? categories.find(category => /电视剧|连续剧|剧集/.test(category.name)) : undefined;
  const categoryId = preferred?.id ?? categories[0].id;
  const filters = await cspAdapter.getFilters(source,categoryId);
  const queryFilters = categoryId === 'bili-tv' && process.env.MARCO_FREE_SERIES === '1' ? {season_status:'1'} : {};
  const page = await cspAdapter.getCatalog(source,{categoryId,page:1,filters:queryFilters});
  assert(page.items.length);
  const next = await cspAdapter.getCatalog(source,{categoryId,page:2,filters:queryFilters});
  assert(next.items.length && next.items[0].id !== page.items[0].id);
  const item = page.items[Number(process.env.MARCO_ITEM_INDEX || 0)];
  const detail = await cspAdapter.getDetail(source,item);
  const search = await cspAdapter.search(source,{keyword:detail.title,page:1});
  assert(search.items.length);
  const selected = detail.episodes[Number(process.env.MARCO_EPISODE_INDEX || 1)] ?? detail.episodes[0] ?? detail.webPlaylist;
  assert(selected);
  const stream = await cspAdapter.getPlayback(source,selected);
  if (/duboku/i.test(source.api)) assert.notEqual(stream.kind, 'web-page');
  const media = new URL(stream.url);
  assert.equal(media.protocol, 'https:');
  let check;
  if (stream.kind === 'web-page') {
    assert(['www.dbku.tv','www.ikanbot.com','www.bilibili.com'].includes(media.hostname));
    const resp = await fetch(media, {signal:AbortSignal.timeout(12000),redirect:'error'});
    assert.equal(resp.status,200);
    const html = await resp.text();
    assert.match(html, /<html|<!doctype/i);
    check = {browser:true,status:resp.status,containsTitle:html.includes(detail.title)};
    if (media.hostname === 'www.dbku.tv') assert(check.containsTitle);
  } else if (media.hostname.endsWith('.bilivideo.com')) {
    const resp = await fetch(media, {method:'HEAD',headers:stream.headers,redirect:'error',signal:AbortSignal.timeout(12000)});
    assert.equal(resp.status,200);
    check = {head:resp.status,contentType:resp.headers.get('content-type')};
    assert.match(check.contentType,/video|octet-stream/);
    if (categoryId === 'bili-tv' && /video\/mp4/i.test(check.contentType)) {
      const header = await fetch(media, {headers:{...stream.headers,Range:'bytes=0-31'},
        redirect:'error',signal:AbortSignal.timeout(12000)});
      if (header.status !== 206 || !/^bytes 0-31\/\d+$/.test(header.headers.get('content-range') || '')) {
        await header.body?.cancel();
        throw Error('媒体 CDN 未返回请求的 MP4 文件头');
      }
      const bytes = Buffer.from(await header.arrayBuffer());
      assert.equal(bytes.length,32);
      assert.equal(bytes.toString('ascii',4,8),'ftyp');
      check.range = header.status;
    }
  } else {
    check = await checkHls(stream.url,stream.headers);
  }
  return {api:source.api,title:detail.title,category:categoryId,categories:categories.length,filters:filters.length,firstPage:page.items.length,
    secondPage:next.items.length,posters:page.items.filter(movie=>movie.posterUrl).length,search:search.items.length,
    hasDetails:!!detail.overview,cast:detail.actors?.length??0,episodes:detail.episodes.length,selected:selected.name,check};
}

async function checkAlternate(sources, browseApi = 'csp_WexAiIkanBotGuard') {
  const Module = require('node:module');
  const old = Module._load;
  const browse = sources.find(s=>s.api===browseApi);
  const target = sources.find(s=>s.api==='csp_WexAiDuBoKuGuard');
  assert(browse && target);
  // Exercise the actual router and search queue with just these two enabled.
  Module._load = function(request,parent,...args) {
    if(request==='./source-library') return {
      listMovieSourcesWithCapability:async()=>[browse,target].map(source=>({source})),
    };
    if(request==='./source-adapter-runtime') return {
      searchSourceMovies:cspAdapter.search,getSourceMovieDetail:cspAdapter.getDetail,getSourcePlayback:cspAdapter.getPlayback,
    };
    return old.call(this,request,parent,...args);
  };
  const {findPlayableCatalog}=require('../src/services/playback-routing.ts');
  Module._load=old;
  const list=await cspAdapter.getCatalog(browse,{categoryKey:'series'});
  for(const item of list.items.slice(0,5)){
    const detail=await cspAdapter.getDetail(browse,item);
    const route=await findPlayableCatalog({...item,year:detail.year,title:detail.title},()=>true);
    if(!route) continue;
    assert.equal(route.source.id,target.id);
    const line=route.detail.episodes.filter(e=>e.lineId===route.firstLine);
    if (line.length < 2) continue;
    const selected = [];
    const paths = new Set();
    for (const episode of line.slice(0,2)) {
      const media = await cspAdapter.getPlayback(route.source,episode);
      assert.notEqual(media.kind,'web-page');
      paths.add(new URL(media.url).pathname);
      selected.push({episode:episode.name,check:await checkHls(media.url,media.headers)});
    }
    assert.equal(paths.size,2);
    console.log({from:browse.api,to:route.source.api,title:detail.title,year:detail.year,episodes:line.length,
      selected:JSON.stringify(selected)});
    return;
  }
  throw Error('No verified alternate in the first five series');
}

async function main(){
  const address = 'https://9280.kstore.vip/newwex.json';
  const config = process.env.MARCO_CONFIG_STDIN === '1'
    ? parseLocalTvBoxConfig(fs.readFileSync(0))
    : await fetchAndParseTvBoxConfig(address);
  const sources = config.sites.map((s,i)=>({id:i+1,subscription_id:1,site_key:s.siteKey,api:s.api,api_kind:s.apiKind,name:s.name,
    site_type:s.siteType,searchable:Number(s.searchable),filterable:Number(s.filterable),quick_search:Number(s.quickSearch),
    ext_json:JSON.stringify(s.ext),raw_json:JSON.stringify(s.raw),subscription_config_origin_url:config.configOriginUrl}));
  console.log({imported:sources.length,hasCatalog:sources.filter(s=>cspAdapter.getCapabilities(s).catalog.status==='supported').length});
  if (process.argv[2]==='--alternate') return checkAlternate(sources,process.argv[3]);
  const names=process.argv.length>2?process.argv.slice(2):['csp_AnimeAiMoDuGuard','csp_WexAiDuBoKuGuard'];
  const selected = new Set();
  for (const name of names) {
    const matches = sources.filter(site => site.api === name || site.site_key === name);
    assert(matches.length, name);
    for (const site of matches) selected.add(site);
  }
  for (const site of selected) {
    try { console.log(site.site_key, await checkSite(site)); }
    catch(error) { console.error(site.site_key, site.api, error.message); process.exitCode=1; }
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
