import { parse } from 'node-html-parser';
import type { MovieEpisode, MovieItem } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { direct, fetchText, mediaHeaders, safeAddress } from './rule-request';

const categories = ['电影', '电视剧', '综艺', '动漫'].map((name,i)=>({name,id:String(i+1)}));
const supported = {status:'supported' as const, reason:null};
const detailPath = /^\/(?:index\.php\?m=)?vod-(?:detail|read)-id-(\d+)\.html$/i;

function legacyText(value:string) {
  const input = value.replace(/\\\//g,'/').replace(/%u([0-9a-f]{4})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
  try { return decodeURIComponent(input); } catch { return input; }
}

export function embeddedPlaylist(html:string, base:string):MovieEpisode[] {
  const from = /\bmac_from\s*=\s*['"]([^'"]*)['"]/i.exec(html)?.[1];
  const attr = /\bmac_url\s*=\s*(unescape\s*\(\s*)?['"]([^'"]+)['"]/i.exec(html);
  if (!attr) return [];
  const groups = attr[1] || !attr[2].includes('$') ? legacyText(attr[2]) : attr[2].replace(/\\\//g,'/');
  const labels = legacyText(from || '').split('$$$');
  return groups.split('$$$').slice(0,32).flatMap((group,line) =>
    group.split(/#+/).slice(0,2000).flatMap((entry,index) => {
      const pos = entry.indexOf('$');
      const name = pos>0 ? entry.slice(0,pos).trim() : '第 '+(index+1)+' 集';
      const raw = entry.slice(pos+1).trim();
      if (!/^(?:https?:\/\/|\/|\.\.?\/)/i.test(raw)) return [];
      const url = safeAddress(raw,base);
      if (!url || !direct(url)) return [];
      return [{id:'mac-'+line+'-'+index,name,lineId:'mac-'+line,lineName:labels[line] || '线路 '+(line+1),url}];
    }));
}

export function legacyMacCms(base:URL):CspPortAdapter {
  const origin = base.origin + '/';
  async function read(source:MovieSourceRecord, path:string) {
    const url = safeAddress(path,origin);
    if (!url || new URL(url).origin !== base.origin) throw new Error('无效的旧版 MacCMS 站内链接。');
    const reply = await fetchText(url,mediaHeaders(source,{},origin,url,origin),undefined,source);
    if (new URL(reply.url).origin !== base.origin) throw new Error('旧版 MacCMS 站点发生跨域跳转。');
    return reply;
  }
  async function listing(source:MovieSourceRecord,path:string,page:number) {
    const {body,url}=await read(source,path);
    const doc=parse(body);
    const cards=new Map<string,MovieItem>();
    for(const link of doc.querySelectorAll('a[href]')) {
      const detailUrl=safeAddress(link.getAttribute('href') || '',url);
      if(!detailUrl) continue;
      const target=new URL(detailUrl);
      const id=detailPath.exec(target.pathname+target.search)?.[1];
      if(target.origin!==base.origin || !id) continue;
      const img=link.querySelector('img');
      const title=(link.getAttribute('title') || img?.getAttribute('alt') || link.text).trim();
      if(!title || cards.get(id)?.posterUrl) continue;
      const posterUrl=safeAddress(img?.getAttribute('data-src') || img?.getAttribute('data-original') || img?.getAttribute('src') || '',url);
      cards.set(id,{id,sourceId:source.id,sourceKey:source.site_key,detailUrl,title,posterUrl,year:null,
        remarks:link.querySelector('.note,.pic-text,.remarks')?.text.trim() || null});
    }
    const hasMore=cards.size>0 && doc.querySelectorAll('a[href]').some(link=>
      link.getAttribute('href')?.includes('-pg-'+(page+1)+'-'));
    return {items:[...cards.values()],page,hasMore};
  }
  return {
    getCapabilities:source=>({catalog:supported,detail:supported,playback:supported,
      search:source.searchable===1?supported:{status:'unsupported',reason:'订阅未启用搜索。'}}),
    getCategories:()=>categories,
    getFilters:()=>[{id:'by',name:'排序',options:[{label:'最新',value:'time'},{label:'人气',value:'hits'}]}],
    getCatalog(source,query) {
      const page=Math.max(1,Math.floor(query.page||1));
      const id=query.categoryId || (query.categoryKey==='series'?'2':'1');
      if(!/^\d+$/.test(id)) throw new Error('无效的旧版 MacCMS 分类。');
      const sort=query.filters?.by==='hits'?'hits':'time';
      return listing(source,`/index.php?m=vod-list-id-${id}-pg-${page}-order--by-${sort}-class-0-year--letter--area--lang-.html`,page);
    },
    search(source,query) {
      const page=Math.max(1,Math.floor(query.page||1));
      if(!query.keyword?.trim()) throw new Error('请输入搜索关键词。');
      return listing(source,`/index.php?m=vod-search-pg-${page}-wd-${encodeURIComponent(query.keyword.trim())}.html`,page);
    },
    async getDetail(source,item) {
      if(!/^\d+$/.test(item.id)) throw new Error('无效的影片编号。');
      const path=item.detailUrl || '/index.php?m=vod-detail-id-'+item.id+'.html';
      const target=new URL(path,origin);
      if(detailPath.exec(target.pathname+target.search)?.[1]!==item.id) throw new Error('影片地址与编号不符。');
      const {body,url}=await read(source,path);
      const doc=parse(body);
      return {...item,title:doc.querySelector('h1')?.text.trim() || item.title,
        overview:doc.querySelector('.vod_content,.intro,.content,.description')?.text.trim() || item.remarks,
        episodes:embeddedPlaylist(body,url)};
    },
    async getPlayback(source,episode) {
      const url=safeAddress(episode.url,origin);
      if(!url || !direct(url)) throw new Error('该分集没有提供应用内媒体地址。');
      return {url,headers:mediaHeaders(source,{},origin,url,origin)};
    },
  };
}
