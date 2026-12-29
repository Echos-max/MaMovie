import { parse } from 'node-html-parser';
import type { MovieDetail, MovieEpisode, MovieItem } from '../../types/source-adapter';
import { readMovieFields } from '../movie-identity';
import { captureValue, selectNodes, selectText } from './rule-selectors';
import { direct, safeAddress } from './rule-request';
import { hikerFields, pick, type RuleContext } from './declarative-list';

export const truth = (v:unknown) => /^(?:是|1|true|yes)$/i.test(String(v ?? '').trim());

export function directDetail(ctx:RuleContext, item: MovieItem): MovieDetail | undefined {
  const {rule} = ctx;
  const raw = item.detailUrl || item.id;
  const directPlay = truth(rule['链接是否直接播放']);
  if (!directPlay && !direct(raw)) return;
  const url = safeAddress(pick(rule,'直接播放链接加前缀') + raw + pick(rule,'直接播放链接加后缀'),ctx.base);
  if (!url) throw new Error('无效的直连播放地址。');
  return {...item, overview:null, episodes:[{ id:'direct',name:'正片',url,lineName:'默认线路',lineId:'1' }]};
}

export function parseRuleDetail(ctx: RuleContext, item: MovieItem, body: string, url: string): MovieDetail {
  const { rule, family } = ctx;
  const doc = parse(body);
  const xpath = family === 'xpath';
  const key = (...names:string[]) => pick(rule,...names);
  const field = (name:string,...alternatives:string[]) =>
    captureValue(selectText(doc,key(name,...alternatives),xpath),key(name+'R'));
  const hikerRule = family === 'hiker' ? key('sdetail_find_rule','detail_find_rule') : '';
  const hiker = hikerRule ? hikerFields(hikerRule) : undefined;
  const tabSelector = key('dtFromNode','线路列表数组规则') || '.module-tab-item';
  const tabName = key('dtFromName','线路标题') || 'Text';
  const tabLabels = selectNodes(doc,tabSelector,xpath).map(tab =>
    captureValue(selectText(tab,tabName,xpath),key('dtFromNameR')));
  const groupRule = key('dtUrlNode','播放列表数组规则');
  const groupSelector = groupRule || '.module-play-list,.myui-content__list,.stui-content__playlist,[id^="playlist"]';
  const groups = hiker && !groupRule ? [] : selectNodes(doc,groupSelector,xpath);
  const links = hiker?.list || key('dtUrlSubNode','选集列表数组规则') || (xpath ? '//a' : 'a');
  const title = hiker?.title || key('dtUrlName','选集标题') || 'Text';
  const link = hiker?.id || key('dtUrlId','选集链接') || 'href';
  const reverse = truth(rule['是否反转选集序列'] ?? rule['选集倒序']);
  const episodes: MovieEpisode[] = [];
  const seen = new Set<string>();
  // Avoid promoting navigation links to episodes if the configured group is missing.
  const roots = groups.length ? groups : !groupRule && (hiker || key('选集列表数组规则','dtUrlSubNode')) ? [doc] : [];
  roots.slice(0,64).forEach((group,line) => {
    const lineName = tabLabels[line] || `线路 ${line + 1}`;
    const list: MovieEpisode[] = [];
    const nodes = selectNodes(group,links,xpath);
    nodes.forEach((node,index) => {
      const raw = captureValue(selectText(node,link,xpath),key('dtUrlIdR'));
      if (!raw || raw.startsWith('#') || /^(?:javascript|data|file|magnet):/i.test(raw)) return;
      const href = xpath ? (key('playUrl') || '{playUrl}').replace(/\{(?:playUrl|id)\}/g, () => raw) :
        key('选集链接加前缀') + raw + key('选集链接加后缀');
      const target = safeAddress(href,url);
      if (!target || seen.has(line + ':' + target)) return;
      seen.add(line + ':' + target);
      const name = captureValue(selectText(node,title,xpath),key('dtUrlNameR')) || '第' + (index + 1) + '集';
      list.push({id:line + ':' + index,name,url:target,lineId:String(line+1),lineName});
    });
    episodes.push(...(reverse ? list.reverse() : list));
  });
  const image = field('dtImg','图片详情','详情图片');
  return {
    ...item,
    title:field('dtName','片名详情','详情标题') || item.title,
    overview:field('dtDesc','简介详情','详情内容','简介') || doc.querySelector('.vod_content,.module-info-introduction-content')?.text.trim() || null,
    year:field('dtYear','年代详情','详情年代','年份') || item.year,
    posterUrl:safeAddress(image,url) || item.posterUrl,
    ...readMovieFields({
      actor:field('dtActor','演员详情','详情演员','主演'), director:field('dtDirector','导演详情','详情导演','导演'),
      area:field('dtArea','地区详情','详情地区','地区'), genres:field('dtCate','类型详情','详情类型','类型'),
      remarks:field('dtMark','状态详情'), lang:field('dtLang','语言详情'), vod_score:field('dtScore','评分详情'),
    }), episodes,
  };
}
