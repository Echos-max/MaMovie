import { parse } from 'node-html-parser';
import type { MovieItem } from '../../types/source-adapter';
import { readMovieFields } from '../movie-identity';
import type { CspPortAdapter } from './csp-port-registry';
import { fetchText, safeAddress } from './rule-request';

const origin = 'https://hanxiaoquan.com';
const categories = [
  { id: 'hot', name: '热门韩剧' },
  { id: 'uptodate', name: '今日更新' },
];
const supported = { status: 'supported' as const, reason: null };

async function page(path: string, source: import("../../types/subscription").MovieSourceRecord) {
  const reply = await fetchText(origin + path, { Accept: 'text/html' }, undefined, source);
  if (new URL(reply.url).origin !== origin) throw new Error('韩小圈页面已跳转到其他站点。');
  return parse(reply.body);
}

export const hanxiaoquanPort: CspPortAdapter = {
  getCapabilities: () => ({
    catalog: supported, detail: supported,
    search: { status: 'unsupported', reason: '公开片单未提供搜索入口。' },
    playback: { status: 'unsupported', reason: '详情页会在已启用的点播源中查找匹配的剧集。' },
  }),
  getCategories: () => categories,
  async getCatalog(source, query) {
    const category = query.categoryId || 'hot';
    if (!categories.some(item => item.id === category)) throw new Error('未知的韩小圈栏目。');
    const number = query.page || 1;
    if (number > 1) return { items: [], page: number, hasMore: false };
    const doc = await page('/' + category, source);
    const items = new Map<string, MovieItem>();
    for (const card of doc.querySelectorAll('article.series-thumb')) {
      const path = card.querySelector('a[href]')?.getAttribute('href') || '';
      const id = /^\/hxqdramas\/([\w-]+)$/.exec(path)?.[1];
      const image = card.querySelector('img');
      const title = card.querySelector('h3')?.text.trim() || image?.getAttribute('alt')?.trim();
      if (!id || !title || items.has(id)) continue;
      items.set(id, {
        id, sourceId: source.id, sourceKey: source.site_key, title, year: null, detailUrl: origin + path,
        posterUrl: safeAddress(image?.getAttribute('src') || '', origin),
        remarks: card.querySelector('.desc')?.text.trim() || null,
      });
    }
    if (!items.size) throw new Error('韩小圈未返回可识别的剧集片单。');
    return { items: [...items.values()], page: number, hasMore: false };
  },
  async getDetail(source, item) {
    if (!/^[\w-]{1,128}$/.test(item.id)) throw new Error('无效的韩小圈剧集编号。');
    const doc = await page('/hxqdramas/' + item.id, source);
    const title = doc.querySelector('h1.series-title')?.text.trim();
    if (!title) throw new Error('韩小圈未返回剧集详情。');
    const fields = new Map<string,string>();
    for (const field of doc.querySelectorAll('.series-info-list .info-content')) {
      const key = field.querySelector('.info-title')?.text.trim().replace(/[：:]$/, '');
      const value = field.querySelector('.value')?.text.trim();
      if (key && value) fields.set(key, value);
    }
    return {
      ...item, title, year: fields.get('上映日期')?.match(/\d{4}/)?.[0] || item.year,
      overview: doc.querySelector('.series-description .intro p')?.text.trim() || null,
      ...readMovieFields({ actors: fields.get('主演')?.replace(/^主演[：:]\s*/, ''), genres: fields.get('类型'),
        remarks: fields.get('更新信息'), vod_score: doc.querySelector('.series-rank .rank')?.text }),
      episodes: [],
    };
  },
};
