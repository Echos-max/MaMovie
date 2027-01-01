import { parse } from 'node-html-parser';
import type { MovieCategory, MovieQuery } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';
import { sourceOperation, checkSourceOperation } from '../source-operation';
import { sourceCategories } from './source-categories';
import { spiderFilters } from './spider-filters';
import { directDetail, parseRuleDetail, truth } from './declarative-detail';
import { parseListing, pick, type Family, type RuleContext } from './declarative-list';
import { captureValue, selectNodes, selectText } from './rule-selectors';
import {
  address, direct, fetchText, loadRule, mediaHeaders, pageMedia, parsedExt, record, safeAddress, searchTemplate, str,
  type Rule,
} from './rule-request';

const caches = new SourceCache<{ time:number; data:Promise<RuleContext>; ready?:boolean }>(48);
const menus = new SourceCache<{ time:number; list:MovieCategory[] }>(48);
const homeKeys = ['homeUrl','home_url','主页url','主页URL','首页网址','首页链接','首页推荐链接','host'];
const categoryKeys = ['cateUrl','分类链接','class_url_template','url'];
const searchKeys = ['searchUrl','搜索链接','search_url'];
const maxAge = 300000;

function familyOf(api: string): Family | undefined {
  const name = api.trim().replace(/guard$/i,'');
  if (/^csp_XYQ(?:Hiker|Biu)?$/i.test(name)) return 'xyq';
  if (/^csp_XPath(?:Mac)?(?:Filter)?$/i.test(name)) return 'xpath';
  if (/^csp_Hiker$/i.test(name)) return 'hiker';
}

function staticCategories(rule: Rule): MovieCategory[] {
  const manual = Object.entries(record(rule.cateManual)).map(([name,id]) => ({id:str(id),name:name.trim()}));
  if (manual.length) return sourceCategories(manual);
  const names = pick(rule,'class_name','分类名称').split('&');
  const ids = pick(rule,'class_url','分类值','分类名称替换词').split('&');
  return sourceCategories(names.map((name,index) => ({name:name.trim(),id:ids[index]?.trim() || ''})));
}

function expand(value: string, category: string, page: number, keyword = '', filters?: MovieQuery['filters']) {
  const values:Record<string,string> = {
    ...filters, cateId:category, tid:category, pg:String(page), catePg:String(page), page:String(page),
    wd:keyword, keyword, searchKey:keyword,
  };
  const template = value.replace(/\[([^\]]*(?:fypage|\{(?:pg|catePg|page)\})[^\]]*)\]/gi,
    (_,part) => page <= 1 ? '' : part);
  const raw = template.replace(/\{(?:fl\.)?([\w-]+)\}|\b(fyclass|fypage|fyfilter|fyid|fykeyword|fysclass|fykey)\b|\*\*/gi,
    (token, key:string|undefined) => {
      if (key) return encodeURIComponent(Object.hasOwn(values,key) ? values[key] : '');
      if (/^fypage$/i.test(token)) return String(page);
      if (/^fy(?:s?class|id)$/i.test(token)) return encodeURIComponent(category);
      if (/^fyfilter$/i.test(token)) return '';
      return encodeURIComponent(keyword);
    });
  if (/[\r\n{}]|(?:^|;)js:/i.test(raw)) throw new Error('该地址不是可直接使用的网页规则。');
  return raw;
}

async function contextFor(source: MovieSourceRecord) {
  checkSourceOperation(source);
  const scoped = !!sourceOperation(source);
  const cached = caches.get(source);
  if (cached && Date.now() - cached.time < maxAge && (!scoped || cached.ready)) return cached.data;
  const data = loadRule(source).then(({rule,origin}): RuleContext => {
    const family = familyOf(source.api);
    if (!family) throw new Error('无法识别网页规则类型。');
    const home = pick(rule,...homeKeys);
    const fallback = pick(rule,...categoryKeys,...searchKeys);
    if (!home && !fallback) throw new Error('规则缺少首页或列表地址。');
    const url = expand((home || fallback).split(';')[0],'',1);
    const base = address(url,origin);
    return { family,rule,base:home ? base : new URL(base).origin + '/' };
  });
  if (!scoped) caches.set(source,{time:Date.now(),data});
  try {
    const result = await data;
    checkSourceOperation(source);
    caches.set(source,{time:Date.now(),data:Promise.resolve(result),ready:true});
    return result;
  }
  catch (error) {
    if (caches.get(source)?.data === data) caches.delete(source);
    throw error;
  }
}

function request(source: MovieSourceRecord, ctx: RuleContext, url: string, form?: string) {
  return fetchText(url,mediaHeaders(source,ctx.rule,ctx.base,url,ctx.base),form,source);
}

async function categories(source: MovieSourceRecord) {
  const {rule,family,base} = await contextFor(source);
  const manual = staticCategories(rule);
  if (manual.length || family !== 'xpath' || !str(rule.cateNode)) return manual;
  const cached = menus.get(source);
  if (cached && Date.now() - cached.time < maxAge) return cached.list;
  const doc = parse((await request(source,{rule,family,base},base)).body);
  const list = sourceCategories(selectNodes(doc,str(rule.cateNode),true).map(node => ({
    id:captureValue(selectText(node,str(rule.cateId) || '/@href',true),str(rule.cateIdR)),
    name:captureValue(selectText(node,str(rule.cateName) || '/text()',true),str(rule.cateNameR)),
  })));
  if (list.length) menus.set(source,{time:Date.now(),list});
  return list;
}

async function listing(source: MovieSourceRecord, query: MovieQuery, search:boolean) {
  const ctx = await contextFor(source);
  const { rule,base } = ctx;
  const keyword = query.keyword?.trim() || '';
  const page = Math.max(1,Math.floor(query.page || 1));
  const home = !search && page === 1 && !query.categoryId && !query.categoryKey && !!pick(rule,...homeKeys) &&
    !/^(?:0|false|否)$/i.test(str(rule['是否开启获取首页数据'])) &&
    !!pick(rule,'homeVodNode','首页片单列表数组规则','首页列表数组规则','home_find_rule');
  const category = search || home ? '' : query.categoryId || (await categories(source))[0]?.id || '';
  const template = search ? pick(rule,...searchKeys) : home ? pick(rule,'首页推荐链接',...homeKeys)
    : pick(rule,...(query.filters && Object.values(query.filters).some(Boolean) ? ['filterUrl'] : []),...categoryKeys);
  if (search && (!keyword || !template)) throw new Error('规则缺少搜索地址或搜索词。');
  const firstPage = Number(pick(rule,'分类起始页码','startPage') || '1');
  const current = !search && !home && Number.isInteger(firstPage) ? Math.max(0,page + firstPage - 1) : page;
  const fill = (input:string) => expand(input,category,current,keyword,query.filters);
  const {url,form} = search ? searchTemplate(template,fill,base) :
    {url:template ? address(fill(template.split(/;get;/i)[0]),base) : safeAddress(category,base) || base,form:undefined};
  const result = await request(source,ctx,url,form);
  const items = parseListing(ctx,source,result.body,result.url,search?'search':home?'home':'category');
  if (home && !items.length && pick(rule,...categoryKeys)) {
    const first = (await categories(source))[0];
    if (first) return loadCategory(source,{...query,categoryId:first.id});
  }
  const hasMore = !home && !!items.length && /(?:fypage|\{(?:catePg|pg|page)\})/i.test(template);
  return {items,page,hasMore};
}

function loadCategory(source: MovieSourceRecord, query: MovieQuery): ReturnType<NonNullable<CspPortAdapter['getCatalog']>> {
  return listing(source,query,false);
}

const adapter: CspPortAdapter = {
  getCapabilities(source) {
    const ext = parsedExt(source);
    const rule = record(ext);
    const remote = typeof ext === 'string' && !!ext.trim() &&
      (ext.trim().startsWith('{') || !!safeAddress(ext,source.subscription_config_origin_url || ''));
    if (!remote && !pick(rule,...homeKeys,...categoryKeys,...searchKeys)) {
      const pending = {status:'pending' as const,reason:'请在 ext 中提供网页规则 JSON 或规则地址。'};
      return {catalog:pending,search:pending,detail:pending,playback:pending};
    }
    const family = familyOf(source.api);
    const label = family === 'xpath' ? 'XPath' : family === 'xyq' ? 'XYQ' : 'Hiker';
    const ok = {status:'supported' as const,reason:label+' 声明式规则，需实际验证页面和选集。'};
    const no = {status:'unsupported' as const,reason:'该片源未启用搜索或没有搜索规则。'};
    return {catalog:ok,search:source.searchable && (remote || pick(rule,...searchKeys)) ? ok : no,detail:ok,playback:ok};
  },
  getCategories:categories,
  async getFilters(source,id) {
    const {rule} = await contextFor(source);
    return spiderFilters(rule.filters ?? rule.filter ?? rule['筛选'],id);
  },
  getCatalog:loadCategory,
  search:(source,query) => listing(source,query,true),
  async getDetail(source,item) {
    const ctx = await contextFor(source);
    const link = directDetail(ctx,item);
    if (link) return link;
    const tpl = pick(ctx.rule,'dtUrl');
    const target = item.detailUrl || (tpl ? tpl.replace(/\{(?:vid|id)\}|\bfyid\b/gi, token =>
      token.toLowerCase() === 'fyid' ? encodeURIComponent(item.id) : item.id) : item.id);
    const reply = await request(source,ctx,address(target,ctx.base));
    return parseRuleDetail(ctx,item,reply.body,reply.url);
  },
  async getPlayback(source,episode) {
    const ctx = await contextFor(source);
    const {base,rule} = ctx;
    const url = address(episode.url,base);
    if (direct(url) || truth(rule['链接是否直接播放'])) return {url,headers:mediaHeaders(source,rule,base,url,base)};
    const reply = await request(source,ctx,url);
    const stream = pageMedia(reply.body,reply.url);
    if (!stream) throw new Error('此选集页面未提供可以直接播放的媒体地址。');
    return {url:stream,headers:mediaHeaders(source,rule,base,stream,reply.url)};
  },
};

export function declarativePort(source: MovieSourceRecord) {
  return familyOf(source.api) ? adapter : undefined;
}
