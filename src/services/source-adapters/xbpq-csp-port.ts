import { biuRule, biuCategory, isBiu } from './biubiu-rule';
import { parse } from 'node-html-parser';
import type { MovieSourceRecord } from '../../types/subscription';
import type { MovieCategory, MovieDetail, MovieEpisode, MovieItem, MovieQuery } from '../../types/source-adapter';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';
import { sourceCategories } from './source-categories';
import { spiderFilters } from './spider-filters';

import { readMovieFields } from '../movie-identity';
import {
  address, direct, fetchText, headers, loadRule, mediaHeaders, pageMedia, parsedExt,
  record, safeAddress, searchTemplate, str, type Rule,
} from './rule-request';
type Node = ReturnType<typeof parse>;
const configs = new SourceCache<{ rule: Rule; base: string; expires: number }>(32);
const pending = { status: 'pending' as const, reason: 'XBPQ 需要站点的 ext JSON 规则。' };
const supported = { status: 'supported' as const, reason: 'XBPQ / XBiubiu 截取规则，需实际验证页面和播放地址。' };
const unsupported = { status: 'unsupported' as const, reason: '此规则未提供搜索地址。' };
async function config(source: MovieSourceRecord) {
  const cached = configs.get(source);
  if (cached && cached.expires > Date.now()) return cached;
  const { rule: input, origin } = await loadRule(source);
  const rule = isBiu(source.api) ? biuRule(input) : input;
  const home = str(rule['主页url'] || rule['主页URL']);
  const categoryUrl = str(rule['分类url'] || rule['分类URL']);
  if (!home && !categoryUrl) throw new Error('XBPQ 规则缺少主页url/分类url。');
  const base = address(home || categoryUrl.split('{')[0],origin);
  const result = { rule, base, expires:Date.now()+300000 };
  configs.set(source,result);
  return result;
}
function classes(rule: Rule): MovieCategory[] {
  return sourceCategories(str(rule['分类']).split('#').flatMap(entry => {
    const i = entry.lastIndexOf('$');
    return i > 0 ? [{name:entry.slice(0,i).trim(),id:entry.slice(i+1).trim()}] : [];
  }));
}
function nav(html: string, base: string): MovieCategory[] {
  const result: MovieCategory[] = [];
  for (const el of parse(html).querySelectorAll('a[href]')) {
    const href = safeAddress(el.getAttribute('href') || '',base);
    if (!href) continue;
    const url = new URL(href);
    if (url.origin !== new URL(base).origin) continue;
    const match = url.pathname.match(/\/(?:vodtype|vodshow)\/(\d+)(?:-[^/]*)?\.html$/);
    const name = el.text.trim();
    if (match && name && name.length < 40) result.push({ id:match[1],name });
  }
  return sourceCategories(result);
}
// Basic XBPQ delimiter expressions. Complex JS, replace/regex modifiers and
// protected/encoded payloads are not silently interpreted as ordinary rules.
function findBoundary(body:string, expression:string, offset:number): {index:number;end:number} | null {
  if (expression.length > 2048 || !expression.replace(/\*/g,'')) throw new Error('XBPQ 截取边界无效。');
  const parts=expression.split('*').filter(Boolean);
  const index=body.indexOf(parts[0],offset);
  if(index<0)return null;
  let end=index+parts[0].length;
  for(const part of parts.slice(1)){
    const next=body.indexOf(part,end);
    if(next<0)return null;
    end=next+part.length;
  }
  return {index,end};
}
function slices(body: string, expression: string, include = false): string[] {
  const [start,end,...extra] = expression.split('&&');
  if (extra.length || !start || !end || expression.includes('[替换:')) throw new Error('XBPQ 暂不支持此复杂截取表达式。');
  const out: string[] = [];
  let offset=0;
  while(offset<body.length&&out.length<1000){
    const a=findBoundary(body,start,offset);if(!a)break;
    const b=findBoundary(body,end,a.end);if(!b)break;
    out.push(include?body.slice(a.index,b.end):body.slice(a.end,b.index));
    offset=b.end;
  }
  return out;
}
function extract(body: string, expression: string): string {
  if (!expression) return '';
  const expr = expression.split('+');
  if (expr.length > 1) return expr.map(part=>part.includes('&&')?extract(body,part):part).join('');
  return expression.includes('&&') ? slices(body,expression)[0] ?? '' : expression;
}
const clean = (value: string) => parse(value).text.replace(/\s+/g,' ').trim();
function format(template: string, values: Record<string,string>, base: string): string {
  const raw = template.split(';;')[0].replace(/\{([\w]+)\}/g,(_,key)=>encodeURIComponent(values[key] ?? ''));
  if (/\{[^}]+\}/.test(raw)) throw new Error('XBPQ 不支持此 URL 模板。');
  return address(raw,base);
}
function decorated(value:string,key:string,rule:Rule) {
  if (!value || /^https?:\/\//i.test(value)) return value;
  return str(rule[key+'前缀']) + value + str(rule[key+'后缀']);
}
function items(source: MovieSourceRecord, body: string, base: string, rule: Rule, search = false): MovieItem[] {
  const prefix = search?'搜索':'';
  const select = (key: string) => str(rule[prefix+key] || rule[key]);
  const array = select('数组');
  const fields = (scope:string,node?:Node) => {
    const attr = (key:string) => node?.getAttribute(key) || '';
    const anchor = node?.querySelector('a[href]');
    const image = node?.querySelector('img');
    const title = clean(extract(scope,select('标题')) || attr('title') || anchor?.getAttribute('title') || image?.getAttribute('alt') || anchor?.text || '');
    const url = safeAddress(decorated(extract(scope,select('链接')) || attr('href') || anchor?.getAttribute('href') || '','链接',rule),base);
    const pic = safeAddress(decorated(extract(scope,select('图片')) || image?.getAttribute('data-original') || image?.getAttribute('data-src') || image?.getAttribute('src') || '','图片',rule),base);
    if (!title || !url) return [];
    return [{id:url,sourceId:source.id,sourceKey:source.site_key,title,detailUrl:url,posterUrl:pic,year:null,remarks:clean(extract(scope,select('副标题'))) || null}];
  };
  let list: MovieItem[];
  if (array && !/^\s*[\[{]/.test(body)) {
    const second = select('二次截取');
    // Plain two-boundary only; explicit rule errors remain visible.
    const scope = second && second.includes('&&') ? slices(body,second)[0] || '' : body;
    list = slices(scope,array,true).flatMap(part=>fields(part,parse(part)));
  } else {
    try {
      const json = record(JSON.parse(body));
      const rows = Array.isArray(json.list) ? json.list : Array.isArray(record(json.data).list) ? record(json.data).list as unknown[] : [];
      const output = rows.flatMap(v=>{
        const r = record(v), id = str(r.vod_id || r.id), title = str(r.vod_name || r.name);
        const detail = str(r.vod_url || r.url) || (id && str(rule['链接前缀']) ? decorated(id,'链接',rule) : id ? '/voddetail/'+encodeURIComponent(id)+'.html' : '');
        const url = safeAddress(detail,base); if (!title || !url) return [];
        return [{id:url,title,sourceId:source.id,sourceKey:source.site_key,detailUrl:url,posterUrl:safeAddress(str(r.vod_pic || r.pic),base),year:str(r.vod_year)||null,remarks:str(r.vod_remarks)||null}];
      });
      if (output.length) return output;
    } catch { /* HTML */ }
    const doc = parse(body);
    list = doc.querySelectorAll('a[href*="/voddetail/"],a[href*="/vdetail/"],a[href*="/detail/"]').flatMap(node=>fields(node.toString(),node));
  }
  return [...new Map(list.map(item=>[item.id,item])).values()];
}
function episodes(body:string,base:string,rule:Rule): MovieEpisode[] {
  const blocks = str(rule['播放数组']) ? slices(body,str(rule['播放数组']),true) : [];
  const lineTitles = str(rule['线路数组']) ? slices(body,str(rule['线路数组']),true) : [];
  const nodes = blocks.length ? blocks : parse(body).querySelectorAll('.module-play-list-content,.module-blocklist,.myui-content__list,.stui-content__playlist').map(x=>x.toString());
  const out: MovieEpisode[] = [];
  const push = (entry:string,line:number,index:number,node?:Node) => {
    const href = extract(entry,str(rule['播放链接'])) || node?.getAttribute('href') || '';
    const url = safeAddress(decorated(href,'播放链接',rule),base); if (!url) return;
    const name = clean(extract(entry,str(rule['播放标题'])) || node?.text || '') || `第${index+1}集`;
    const lineName = clean(extract(lineTitles[line] || '',str(rule['线路标题'])) || '') || `线路${line+1}`;
    out.push({id:`${line}:${index}`,name,url,lineId:String(line),lineName});
  };
  nodes.forEach((block,line)=>{
    const start = out.length;
    const array = str(rule['播放列表']);
    if (array) slices(block,array,true).forEach((entry,index)=>push(entry,line,index,parse(entry).querySelector('a[href]')||undefined));
    else parse(block).querySelectorAll('a[href]').forEach((node,index)=>push(node.toString(),line,index,node));
    if (rule['反转选集'] === true) out.push(...out.splice(start).reverse());
  });
  if (!out.length && !str(rule['播放数组'])) parse(body).querySelectorAll('a[href*="/vodplay/"],a[href*="/play/"]').forEach((node,index)=>push(node.toString(),0,index,node));
  return out;
}
const xbpq: CspPortAdapter = {
  getCapabilities(source) {
    const ext = parsedExt(source);
    const inline = isBiu(source.api) ? biuRule(record(ext)) : record(ext);
    const valid = typeof ext === 'string' ? !!ext.trim() :
      !!str(inline['主页url'] || inline['主页URL'] || inline['分类url'] || inline['分类URL']);
    if (!valid) return {catalog:pending,detail:pending,search:pending,playback:pending};
    return {catalog:supported,detail:supported,playback:supported,search: source.searchable === 1 && (typeof ext === 'string' || !!str(inline['搜索url'] || inline['搜索URL'])) ? supported : unsupported};
  },
  async getCategories(source) {
    const {rule,base}=await config(source);
    const menu=classes(rule);
    if (menu.length) return menu;
    const reply=await fetchText(base,headers(source,rule),undefined,source);
    return nav(reply.body,reply.url);
  },
  async getFilters(source,id) {
    const {rule}=await config(source);
    return spiderFilters(rule.filters || rule['筛选'],id);
  },
  async getCatalog(source,query) {
    const {rule,base}=await config(source);
    const page=Math.max(1,Math.floor(query.page||1));
    let id=query.categoryId || classes(rule)[0]?.id || '';
    if (!id && query.categoryKey) id=(await xbpq.getCategories!(source))[0]?.id || '';
    const biu = isBiu(source.api);
    const template = biu ? biuCategory(rule,id) : str(rule['分类url'] || rule['分类URL']);
    const home = !query.categoryId && !query.categoryKey && page===1 && !!str(rule['主页url'] || rule['主页URL']);
    const pg = String(biu && str(rule.qishiye) === '0' ? page - 1 : page);
    const url = home ? base : format(template,{...query.filters,cateId:id,catePg:pg,pg},base);
    const reply=await fetchText(url,mediaHeaders(source,rule,base,url,base),undefined,source);
    const list=items(source,reply.body,reply.url,biu && home ? biuRule(rule,'home') : rule);
    return {items:list,page,hasMore:list.length>0 && /\{(?:catePg|pg)\}/.test(template)};
  },
  async search(source,query:MovieQuery) {
    const {rule,base}=await config(source);
    const page=Math.max(1,Math.floor(query.page||1));
    const template=str(rule['搜索url'] || rule['搜索URL']);
    if (!template || !query.keyword?.trim()) throw new Error('XBPQ 规则缺少搜索url或搜索词。');
    const search = searchTemplate(template, value => value.replace(/\{(wd|pg|catePg)\}/g, (_,key) =>
      key === 'wd' ? encodeURIComponent(query.keyword!.trim()) : String(page)), base);
    const reply=await fetchText(search.url,mediaHeaders(source,rule,base,search.url,base),search.form,source);
    const list=items(source,reply.body,reply.url,isBiu(source.api) ? biuRule(rule,'search') : rule,true);
    return {items:list,page,hasMore:list.length>0 && /\{(?:catePg|pg)\}/.test(template)};
  },
  async getDetail(source,item):Promise<MovieDetail> {
    const {rule,base}=await config(source);
    const url = address(item.detailUrl||item.id,base);
    const reply=await fetchText(url,mediaHeaders(source,rule,base,url,base),undefined,source);
    const doc=parse(reply.body);
    const overview=clean(extract(reply.body,str(rule['简介'])) || doc.querySelector('.module-info-introduction-content,.vod_content,.stui-content__desc')?.text || '') || null;
    const field = (key: string) => clean(extract(reply.body,str(rule[key])));
    return {...item,overview,year:field('年份') || item.year, ...readMovieFields({
      actor:field('主演') || field('演员'), director:field('导演'), area:field('地区'), genres:field('类型'),
      remarks:field('状态'),
    }), episodes:episodes(reply.body,reply.url,rule)};
  },
  async getPlayback(source,episode) {
    const {rule,base}=await config(source);
    const url=address(episode.url,base);
    if (direct(url)) return {url,headers:mediaHeaders(source,rule,base,url,base)};
    const reply=await fetchText(url,mediaHeaders(source,rule,base,url,base),undefined,source);
    const extracted=safeAddress(extract(reply.body,str(rule['跳转播放链接'])),reply.url);
    const candidate=extracted && direct(extracted) ? extracted : pageMedia(reply.body,reply.url);
    if (candidate) return { url:candidate, headers: mediaHeaders(source,rule,base,candidate,reply.url) };
    throw new Error('此 XBPQ 播放规则需要额外解析、嗅探或加密处理；目前未支持，无法返回直接播放地址。');
  },
};
export function xbpqPort(source: MovieSourceRecord): CspPortAdapter | undefined {
  return isBiu(source.api) || /^csp_XBPQ(?:Filter)?(?:Guard)?$/i.test(source.api.trim()) ? xbpq : undefined;
}
