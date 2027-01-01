import { parse } from 'node-html-parser';
import type { MovieItem } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { fetchText, safeAddress } from './rule-request';

const origin = 'https://www.qtfm.cn';
const categories = [
  { id: '531', name: '历史' }, { id: '545', name: '头条' }, { id: '521', name: '有声小说' },
  { id: '533', name: '财经' }, { id: '537', name: '教育' }, { id: '3496', name: '评书' },
];
const categoryIds = new Set(categories.map(item => item.id));
const supported = { status: 'supported' as const, reason: null };

async function page(path: string, source: MovieSourceRecord) {
  const url = origin + path;
  const response = await fetchText(url, { Accept: 'text/html' }, undefined, source);
  if (new URL(response.url).origin !== origin) throw new Error('蜻蜓 FM 官网已跳转到其他站点。');
  return parse(response.body);
}

async function albums(source: MovieSourceRecord, category: string, number: number) {
  const doc = await page(`/categories/${category}/0/${number}/`, source);
  const items = new Map<string, MovieItem>();
  for (const link of doc.querySelectorAll('a.link[href^="/channels/"]')) {
    const id = /^\/channels\/(\d{1,12})\/?$/.exec(link.getAttribute('href') ?? '')?.[1];
    const title = link.querySelector('.name')?.text.trim() || link.text.replace(/^专辑\s*/, '').trim();
    if (!id || !title || items.has(id)) continue;
    const cover = doc.querySelector(`a.coverImg[href="/channels/${id}"] img, a.coverImg[href="/channels/${id}/"] img`);
    const poster = safeAddress(cover?.getAttribute('src') ?? '', origin);
    items.set(id, { id, title, sourceId: source.id, sourceKey: source.site_key,
      year: null, posterUrl: poster, detailUrl: `${origin}/channels/${id}/`, remarks: null });
  }
  const nextPath = `/categories/${category}/0/${number + 1}`;
  const hasMore = items.size > 0 && doc.querySelectorAll('a[href]').some(link =>
    [nextPath, nextPath + '/'].includes(link.getAttribute('href') ?? ''));
  return { items: [...items.values()], page: number, hasMore };
}

export const qingtingPort: CspPortAdapter = {
  getCapabilities: () => ({ catalog: supported, detail: supported,
    search: { status: 'supported', reason: '在各官网分类首屏按专辑名称筛选。' },
    playback: { status: 'unsupported', reason: '专辑由蜻蜓 FM 官网提供收听。' } }),
  getCategories: () => categories,
  async getCatalog(source, query) {
    const id = query.categoryId || categories[0].id;
    const number = Math.max(1, Math.floor(query.page || 1));
    return categoryIds.has(id) && number <= 100 ? albums(source, id, number) : { items: [], page: number, hasMore: false };
  },
  async search(source, query) {
    const keyword = query.keyword?.normalize('NFKC').trim().toLowerCase();
    const number = query.page || 1;
    if (!keyword || number > 1) return { items: [], page: number, hasMore: false };
    const found = new Map<string, MovieItem>();
    for (let i = 0; i < categories.length; i += 2) {
      const results = await Promise.allSettled(categories.slice(i, i + 2).map(category => albums(source, category.id, 1)));
      for (const result of results) if (result.status === 'fulfilled') {
        for (const item of result.value.items) if (item.title.normalize('NFKC').toLowerCase().includes(keyword)) found.set(item.id, item);
      }
    }
    return { items: [...found.values()], page: 1, hasMore: false };
  },
  async getDetail(source, item) {
    if (!/^\d{1,12}$/.test(item.id)) throw new Error('无效的蜻蜓 FM 专辑编号。');
    const path = `/channels/${item.id}/`;
    const doc = await page(path, source);
    return { ...item, overview: doc.querySelector('meta[name="description"]')?.getAttribute('content') ?? null,
      episodes: [], officialWatchUrl: origin + path };
  },
};
