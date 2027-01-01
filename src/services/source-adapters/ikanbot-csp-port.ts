import { checkSourceOperation, sourceRequestBudget } from '../source-operation';
import { readBoundedSourceText } from '../source-response';
import { parse, type HTMLElement } from 'node-html-parser';
import type { MovieEpisode, MovieItem, MovieListResult, MovieQuery } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import type { CspPortAdapter } from './csp-port-registry';
import { readMovieFields } from '../movie-identity';
import { SourceCache } from './source-cache';
import { resolveSourceHttpUrl } from '../source-http-url';

const origin = 'https://www.ikanbot.com';
const browserHeaders = {
  'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
};
const defaultCatalog = '/hot/index-movie-热门.html';
const seriesCatalog = '/hot/index-tv-热门.html';
const catalogPath = /^\/hot\/index-(?:movie|tv)-[^/?#]+\.html$/;

function playPage(id: string) {
  if (!/^\d+$/.test(id)) throw new Error('无效的 iKanBot 影片 ID。');
  return resolveSourceHttpUrl('/play/' + id, origin);
}
const supported = { status: 'supported' as const, reason: null };
const searchLinks = new SourceCache<Map<string, URL>>();
const menus = new SourceCache<{ id: string; name: string }[]>();

async function getPage(url: URL, source: MovieSourceRecord) {
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(url.href, { signal: controller.signal, headers: browserHeaders });
    if (!response.ok) throw new Error(`iKanBot HTTP ${response.status}`);
    if (response.url && new URL(response.url).origin !== origin) {
      throw new Error('iKanBot 页面跳转到了其他域名。');
    }
    const html = await readBoundedSourceText(response, 2 * 1024 * 1024, 'iKanBot 页面超过大小限制。');
    return parse(html);
  } finally {
    dispose();
  }
}

function hiddenInput(doc: HTMLElement, id: string) {
  const value = doc.querySelector(`#${id}`)?.getAttribute('value')?.trim() ?? '';
  return value && value.length <= 128 ? value : '';
}

/** iKanBot's public player page loads its lines from /api/getResN. */
async function loadPublicLines(videoId: string, mtype: string, referer: string, source: MovieSourceRecord): Promise<MovieEpisode[]> {
  if (!/^\d+$/.test(videoId)) return [];
  const endpoint = resolveSourceHttpUrl(
    `/api/getResN?videoId=${encodeURIComponent(videoId)}&mtype=${encodeURIComponent(mtype || '0')}`,
    origin,
  );
  const { controller, dispose } = sourceRequestBudget(source, 12_000);
  try {
    const response = await fetch(endpoint.href, {
      signal: controller.signal,
      headers: { ...browserHeaders, Accept: 'application/json, text/plain, */*', Referer: referer },
    });
    if (!response.ok) throw new Error(`iKanBot 线路 HTTP ${response.status}`);
    if (response.url && new URL(response.url).origin !== origin) {
      throw new Error('iKanBot 线路接口跳转到了其他域名。');
    }
    const text = await readBoundedSourceText(response, 2 * 1024 * 1024, 'iKanBot 线路响应超过大小限制。');
    const payload = JSON.parse(text) as Record<string, unknown>;
    if (Number(payload.state) !== 1) return [];
    const data = payload.data && typeof payload.data === 'object' ? payload.data as Record<string, unknown> : {};
    const lines = Array.isArray(data.list) ? data.list : [];
    const episodes: MovieEpisode[] = [];
    const seen = new Set<string>();
    const usedLineIds = new Set<string>();
    for (let lineIndex = 0; lineIndex < lines.length && lineIndex < 100; lineIndex += 1) {
      const line = lines[lineIndex];
      if (!line || typeof line !== 'object') continue;
      const record = line as Record<string, unknown>;
      let resources: unknown;
      try { resources = JSON.parse(String(record.resData ?? '')); } catch { continue; }
      if (!Array.isArray(resources)) continue;
      const rawSite = String(record.siteId ?? '').replace(/[^\w-]/g, '').slice(0, 32);
      let lineId = `ik-${rawSite || 'line-' + (lineIndex + 1)}`;
      while (usedLineIds.has(lineId)) lineId += '_';
      usedLineIds.add(lineId);
      let lineName = '';
      resources.forEach((resource, resourceIndex) => {
        if (!resource || typeof resource !== 'object') return;
        const item = resource as Record<string, unknown>;
        const flag = typeof item.flag === 'string' ? item.flag.trim() : '';
        if (flag) lineName = flag;
        for (const chunk of String(item.url ?? '').split('#')) {
          const separator = chunk.indexOf('$');
          if (separator < 0) continue;
          const name = chunk.slice(0, separator).trim();
          const raw = chunk.slice(separator + 1).trim();
          if (!/^https?:\/\//i.test(raw)) continue;
          let media: URL;
          try { media = new URL(raw); } catch { continue; }
          if (media.username || media.password || seen.has(media.href)) continue;
          seen.add(media.href);
          episodes.push({
            id: `${lineId}:${resourceIndex}:${episodes.length}`,
            name: name || `第 ${episodes.length + 1} 集`,
            url: media.href,
            lineId,
            lineName: lineName || `线路 ${lineIndex + 1}`,
          });
          if (episodes.length >= 2000) return;
        }
      });
      if (episodes.length >= 2000) break;
    }
    return episodes;
  } finally {
    dispose();
  }
}

function poster(candidate: string | undefined): string | null {
  try {
    if (!candidate) return null;
    const url = resolveSourceHttpUrl(candidate, origin);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch {
    return null;
  }
}

function readItems(source: MovieSourceRecord, doc: HTMLElement): MovieItem[] {
  const items = new Map<string, MovieItem>();
  for (const link of doc.querySelectorAll('a[href^="/play/"]')) {
    const path = link.getAttribute('href') ?? '';
    const match = /^\/play\/(\d+)$/.exec(path);
    const image = link.querySelector('img');
    const title = image?.getAttribute('alt')?.trim() || link.text.trim();
    if (!match || !title || items.has(match[1])) continue;
    const id = match[1];
    items.set(id, {
      id,
      title,
      sourceId: source.id,
      sourceKey: source.site_key,
      posterUrl: poster(image?.getAttribute('data-src') ?? image?.getAttribute('src')),
      detailUrl: origin + path,
      year: null,
      remarks: null,
    });
  }
  return [...items.values()];
}

function nextLink(doc: HTMLElement) {
  return doc.querySelectorAll('a[href]').find(link => link.text.trim() === '下一页')?.getAttribute('href');
}

function pageOf(query: MovieQuery) {
  return Math.max(1, Math.floor(query.page || 1));
}

export const ikanbotPort: CspPortAdapter = {
  getCapabilities: source => ({
    catalog: supported,
    detail: supported,
    search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '订阅未启用搜索。' },
    playback: supported,
  }),
  async getCategories(source) {
    const cached = menus.get(source);
    if (cached) return cached;
    const pages = await Promise.allSettled([defaultCatalog, seriesCatalog].map(path =>
      getPage(resolveSourceHttpUrl(path, origin), source)));
    const categories = new Map<string, string>();
    for (const page of pages) {
      if (page.status !== 'fulfilled') continue;
      for (const link of page.value.querySelectorAll('.nav a[href]')) {
        const path = link.getAttribute('href') ?? '';
        const name = link.text.trim();
        if (!name || !catalogPath.test(path) || categories.has(path)) continue;
        categories.set(path, path.startsWith('/hot/index-tv-') && path !== seriesCatalog ? '剧集 · ' + name : name);
      }
    }
    if (!categories.size) throw new Error('iKanBot 分类页面没有返回可用栏目。');
    const result = [...categories].map(([id, name]) => ({ id, name }));
    if (pages.every(page => page.status === 'fulfilled')) menus.set(source, result);
    return result;
  },
  async getCatalog(source, query): Promise<MovieListResult> {
    const page = pageOf(query);
    const category = query.categoryId || (query.categoryKey === 'series' ? seriesCatalog : defaultCatalog);
    if (!catalogPath.test(category)) throw new Error('无效的 iKanBot 分类。');
    const path = page === 1 ? category : category.replace(/\.html$/, `-p-${page}.html`);
    const doc = await getPage(resolveSourceHttpUrl(path, origin), source);
    return { items: readItems(source, doc), page, hasMore: Boolean(nextLink(doc)?.startsWith('/hot/')) };
  },
  async search(source, query): Promise<MovieListResult> {
    const keyword = query.keyword?.trim();
    if (!keyword) throw new Error('请输入搜索关键词。');
    const page = pageOf(query);
    const links = searchLinks.get(source) ?? new Map<string, URL>();
    const key = JSON.stringify([keyword, page]);
    const url = page === 1 ? resolveSourceHttpUrl(`/search?q=${encodeURIComponent(keyword)}`, origin) : links.get(key);
    if (!url) throw new Error('请先加载前一页 iKanBot 搜索结果。');
    const doc = await getPage(url, source);
    const next = nextLink(doc);
    const nextUrl = next?.startsWith('/search?') ? resolveSourceHttpUrl(next, origin) : null;
    if (nextUrl && nextUrl.searchParams.get('q') === keyword && Number(nextUrl.searchParams.get('p')) === page + 1) {
      links.set(JSON.stringify([keyword, page + 1]), nextUrl);
      if (links.size > 32) {
        const first = links.keys().next().value;
        if (first) links.delete(first);
      }
    } else {
      links.delete(JSON.stringify([keyword, page + 1]));
    }
    searchLinks.set(source, links);
    return { items: readItems(source, doc), page, hasMore: links.has(JSON.stringify([keyword, page + 1])) };
  },
  async getDetail(source, item) {
    const url = playPage(item.id);
    const doc = await getPage(url, source);
    const heading = doc.querySelector('h2.meta.title');
    const metadata = heading?.parentNode?.querySelectorAll('h3.meta').map(field => field.text.trim()).filter(Boolean) ?? [];
    const year = metadata.find(field => /^(?:19|20)\d{2}$/.test(field));
    const yearIndex = year ? metadata.indexOf(year) : -1;
    const aliases = metadata.slice(0, Math.max(0, yearIndex))
      .flatMap(names => names.split(/[,，、]/)).map(name => name.trim()).filter(Boolean).slice(0, 20);
    const credits = yearIndex >= 0 ? metadata[yearIndex + 2]?.split(/[／/]/) : undefined;
    const fields = credits && credits.length === 2
      ? readMovieFields({ area: metadata[yearIndex + 1], director: credits[0], actors: credits[1] }) : {};
    const currentId = hiddenInput(doc, 'current_id') || item.id;
    const mtype = hiddenInput(doc, 'mtype');
    const episodes = await loadPublicLines(currentId, mtype, url.href, source).catch(() => { checkSourceOperation(source); return [] as MovieEpisode[]; });
    return {
      ...item, ...fields,
      ...(aliases.length ? { aliases } : {}),
      title: heading?.text.trim() || doc.querySelector('#video_title')?.text.trim() || item.title,
      posterUrl: poster(doc.querySelector('meta[property="og:image"]')?.getAttribute('content')) ??
        poster(doc.querySelector('#playList img.cover')?.getAttribute('data-src')) ?? item.posterUrl,
      year: year ?? item.year,
      overview: metadata.filter(field => field !== year).join('\n') || item.remarks,
      episodes,
      webPlaylist: episodes.length === 0 && doc.querySelector('#lineContent') && doc.querySelector('#ikanbot-player')
        ? { id: item.id, name: '网页选集', url: url.href }
        : undefined,
    };
  },
  async getPlayback(_, playlist) {
    if (playlist.lineId?.startsWith('ik-')) {
      let media: URL;
      try { media = new URL(playlist.url); } catch { throw new Error('无效的 iKanBot 播放地址。'); }
      if (!/^https?:$/.test(media.protocol) || media.username || media.password) {
        throw new Error('无效的 iKanBot 播放地址。');
      }
      return { url: media.href, headers: { Referer: origin + '/' } };
    }
    const url = playPage(playlist.id);
    if (playlist.url !== url.href) throw new Error('无效的 iKanBot 网页播放地址。');
    return { kind: 'web-page', url: url.href };
  },
};
