import { parse } from 'node-html-parser';
import type { MovieItem } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { fetchText, safeAddress } from './rule-request';

const listing = 'https://cn.babybus.com/product/video';
const category = { id: 'animation', name: '官方动画' };
const supported = { status: 'supported' as const, reason: null };
type Album = { title: string; episodes: string[]; poster: string | null };
let catalogue: { expires: number; albums: Map<string, Album> } | undefined;
let loading: Promise<Map<string, Album>> | undefined;

async function loadCatalogue(source: MovieSourceRecord) {
  if (catalogue && catalogue.expires > Date.now()) return catalogue.albums;
  if (loading) return loading;
  loading = (async () => {
    const reply = await fetchText(listing, { Accept: 'text/html' }, undefined, source);
    if (new URL(reply.url).origin !== new URL(listing).origin) throw new Error('宝宝巴士官网已跳转到其他站点。');
    const doc = parse(reply.body);
    const albums = new Map<string, Album>();
    for (const card of doc.querySelectorAll('.album-list .album-item')) {
      const title = card.querySelector('.album-title')?.text.trim();
      if (!title || title.length > 120) continue;
      const episodes = card.querySelectorAll('.detail-item .title').map(node => node.text.trim()).filter(Boolean);
      if (!episodes.length) continue;
      const image = card.querySelector('img[alt^="宝宝巴士"]');
      const poster = safeAddress(image?.getAttribute('data-src') || image?.getAttribute('src') || '', listing);
      albums.set(`album:${title}`, { title, episodes, poster });
    }
    if (!albums.size) throw new Error('宝宝巴士官网暂未返回动画目录。');
    catalogue = { albums, expires: Date.now() + 5 * 60_000 };
    return albums;
  })();
  try { return await loading; }
  finally { loading = undefined; }
}

function item(source: MovieSourceRecord, id: string, album: Album): MovieItem {
  return {
    id, sourceId: source.id, sourceKey: source.site_key, title: album.title, year: null,
    posterUrl: album.poster, detailUrl: listing, remarks: `官网列出 ${album.episodes.length} 集`,
  };
}

export const babybusPort: CspPortAdapter = {
  getCapabilities: () => ({ catalog: supported, detail: supported, search: supported,
    playback: { status: 'unsupported', reason: '请在宝宝巴士官网选择剧集观看。' } }),
  getCategories: () => [category],
  async getCatalog(source, query) {
    const page = query.page || 1;
    if (page > 1 || query.categoryId && query.categoryId !== category.id) return { items: [], page, hasMore: false };
    const albums = await loadCatalogue(source);
    return { items: [...albums].map(([id, album]) => item(source, id, album)), page, hasMore: false };
  },
  async search(source, query) {
    const page = query.page || 1;
    const keyword = query.keyword?.normalize('NFKC').trim().toLowerCase();
    if (page > 1 || !keyword) return { items: [], page, hasMore: false };
    const albums = await loadCatalogue(source);
    const matches = (title: string) => title.normalize('NFKC').toLowerCase().includes(keyword);
    const items = [...albums].filter(([, album]) => matches(album.title) || album.episodes.some(matches))
      .map(([id, album]) => item(source, id, album));
    return { items, page, hasMore: false };
  },
  async getDetail(source, selected) {
    const album = (await loadCatalogue(source)).get(selected.id);
    if (!album) throw new Error('宝宝巴士官网已更新片单，请重新打开动画。');
    return { ...item(source, selected.id, album), overview: album.episodes.slice(0, 8).join('、'),
      episodes: [], officialWatchUrl: listing };
  },
};
