import { parse, type HTMLElement } from 'node-html-parser';
import type { MovieItem } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { readMovieAliases } from '../movie-identity';
import { captureValue, jsonField, selectNodes, selectText } from './rule-selectors';
import { record, safeAddress, str, type Rule } from './rule-request';

export type Family = 'xyq' | 'xpath' | 'hiker';
export type Listing = 'home' | 'category' | 'search';
export type RuleContext = { rule: Rule; base: string; family: Family };
type Keys = { list: string; title: string; picture: string; note: string; id: string;
  prefix?: string; suffix?: string; picturePrefix?: string; pictureSuffix?: string;
  titleR?: string; idR?: string; pictureR?: string; noteR?: string };

export function pick(rule: Rule, ...keys: string[]) {
  for (const key of keys) {
    const value = str(rule[key]);
    if (value) return value;
  }
  return '';
}

export function hikerFields(value: string): Keys {
  if (/^\s*(?:js:|<js>|@js:)/i.test(value)) throw new Error('当前 Hiker 规则需要脚本运行时。');
  const parts = value.split(';').map(s => s.trim());
  return { list:parts[0], title:parts[1] || 'Text', picture:parts.length >= 4 ? parts[2] : '',
    note:parts.length > 4 ? parts[3] : '', id:parts[Math.min(4, parts.length - 1)] || 'href' };
}

function fields({rule, family}: RuleContext, mode: Listing): Keys {
  if (family === 'hiker') {
    const key = mode === 'home' ? 'home_find_rule' : mode === 'search' ? 'search_find_rule' : 'find_rule';
    return hikerFields(pick(rule,key,...(mode === 'search' ? ['searchFind'] : []),'find_rule'));
  }
  if (family === 'xpath') {
    const section = {home:'home', category:'cate', search:'sc'}[mode];
    const item = (field:string) => pick(rule, section + 'Vod' + field, 'homeVod' + field, 'cateVod' + field);
    return { list:item('Node'), title:item('Name'), picture:item('Img'), id:item('Id'), note:item('Mark'),
      titleR:item('NameR'), idR:item('IdR'), noteR:item('MarkR'), pictureR:item('ImgR') };
  }
  const prefix = {home:'首页', category:'分类', search:'搜索'}[mode];
  const item = (field:string, ...keys:string[]) => pick(rule,prefix+'片单'+field,'片单'+field,'分类片单'+field,...keys);
  return {
    list:pick(rule,prefix+'片单列表数组规则',prefix+'列表数组规则','分类列表数组规则','列表数组规则','首页片单列表数组规则'),
    title:item('标题','标题规则'), picture:item('图片','图片规则'), id:item('链接','链接规则'),
    note:item('副标题','集数规则'), prefix:item('链接加前缀','链接前缀'),suffix:item('链接加后缀'),
    picturePrefix:item('图片加前缀'), pictureSuffix:item('图片加后缀'),
  };
}

function jsonRows(data: unknown, list: string): unknown[] {
  const path = list.replace(/^(?:json[:：]|json\.)/i,'').replace(/\[\*\]$/, '');
  const selected = path && jsonField(data,path);
  if (Array.isArray(selected)) return selected;
  if (Array.isArray(data)) return data;
  for (const key of ['list','items','vod_list','data.list','data.items','data']) {
    const rows = jsonField(data,key);
    if (Array.isArray(rows)) return rows;
  }
  return [];
}

function first(node: HTMLElement, fields: string[], xpath = false) {
  for (const field of fields) {
    const result = selectText(node, field, xpath);
    if (result) return result;
  }
  return '';
}

export function parseListing(ctx: RuleContext, source: MovieSourceRecord, body: string, url: string, mode: Listing): MovieItem[] {
  const {rule, family} = ctx;
  const spec = fields(ctx, mode);
  const xpath = family === 'xpath';
  const found = new Map<string, MovieItem>();
  function append(key:string, name:string, pic:string, note:string, additional?: Rule) {
    const id = captureValue(key, spec.idR || '');
    const title = captureValue(name, spec.titleR || '');
    if (!title || !id || /^(?:javascript|data|file|magnet):|^#/i.test(id)) return;
    const template = xpath && pick(rule,'dtUrl');
    const target = template ? template.replace(/\{(?:vid|id)\}/g, () => id) :
      (spec.prefix || '') + id + (spec.suffix || '');
    const detailUrl = safeAddress(target, url);
    if (!detailUrl) return;
    const image = captureValue(pic,spec.pictureR || '');
    const posterUrl = image ? safeAddress((spec.picturePrefix || '') + image + (spec.pictureSuffix || ''),url) : null;
    const movieId = xpath ? id : detailUrl;
    if (found.has(movieId)) return;
    found.set(movieId,{ id:movieId, title, sourceId:source.id, sourceKey:source.site_key, detailUrl, posterUrl,
      year:additional ? pick(additional,'vod_year','year') || null : null,
      remarks:captureValue(note,spec.noteR || '') || null, ...readMovieAliases(additional ?? {}) });
  }
  if (/^\s*[\[{]/.test(body)) {
    const rows = jsonRows(JSON.parse(body.trim()),spec.list);
    for (const row of rows.slice(0,1000)) {
      const value = record(row);
      const field = (path:string,...alternatives:string[]) => str(path && jsonField(value,path)) || pick(value,...alternatives);
      append(field(spec.id,'vod_id','id','url','link'),field(spec.title,'vod_name','title','name'),
        field(spec.picture,'vod_pic','pic','image','img'),field(spec.note,'vod_remarks','remarks','note'),value);
    }
  } else {
    if (!spec.list) throw new Error('规则没有配置列表选择器。');
    for (const node of selectNodes(parse(body),spec.list,xpath)) {
      const id = first(node,[spec.id, 'href','a&&href'],xpath);
      const title = first(node,[spec.title,'title','a&&title','img&&alt','a&&Text'],xpath);
      const picture = first(node,[spec.picture,'img&&data-original','img&&data-src','img&&src'],xpath);
      append(id,title,picture,selectText(node,spec.note,xpath));
    }
  }
  return Array.from(found.values());
}
