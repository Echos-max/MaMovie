import type { MovieDetail, MovieEpisode, MovieListResult, MovieQuery } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { alternateEpisodes } from '../episode-navigation';
import { parseWorkTitle, sameWork, type WorkInfo } from '../movie-identity';
import type { CspPortAdapter } from './csp-port-registry';
import { SourceCache } from './source-cache';

const jarPrefix = 'marco:jvm:';
const scriptPrefix = 'marco:script:';
const cooldownMs = 30 * 60 * 1000;
const fallbackUntil = new SourceCache<number>();
const categoryNames = new SourceCache<Map<string, string>>();
const catalogRoutes = new SourceCache<Map<string, { categoryId?: string }>>();
const searchRoutes = new SourceCache<Map<string, boolean>>();
const episodeWorks = new WeakMap<MovieEpisode, WorkInfo>();

const markJar = (id: string) => jarPrefix + id;
const markScript = (id: string) => id.startsWith(jarPrefix) || id.startsWith(scriptPrefix) ? scriptPrefix + id : id;
export const isCspJarId = (id: string) => id.startsWith(jarPrefix);
const fromJar = isCspJarId;
const unmark = (id: string) => fromJar(id) ? id.slice(jarPrefix.length) : id.startsWith(scriptPrefix) ? id.slice(scriptPrefix.length) : id;

function markList(result: MovieListResult, mark: (id: string) => string): MovieListResult {
  return { ...result, items: result.items.map(item => ({ ...item, id: mark(item.id) })) };
}

function markDetail(detail: MovieDetail, mark: (id: string) => string): MovieDetail {
  const tagEpisode = (episode: MovieEpisode) => {
    const tagged = { ...episode, id: mark(episode.id) };
    if (mark === markScript) episodeWorks.set(tagged, { title: detail.title, year: detail.year, aliases: detail.aliases });
    return tagged;
  };
  return { ...detail, id: mark(detail.id), episodes: detail.episodes.map(tagEpisode),
    webPlaylist: detail.webPlaylist && tagEpisode(detail.webPlaylist) };
}

function isCancellation(error: unknown) {
  return error instanceof Error && (error.name === 'AbortError' || error.name === 'CancellationError');
}

function rememberRoute<T>(cache: SourceCache<Map<string, T>>, source: MovieSourceRecord, key: string, route?: T) {
  const routes = cache.get(source) ?? new Map<string, T>();
  routes.delete(key);
  if (route !== undefined) routes.set(key, route);
  if (routes.size > 16) routes.delete(routes.keys().next().value!);
  cache.set(source, routes);
}

async function tryPort<T>(source: MovieSourceRecord, primary: () => Promise<T>, fallback: () => Promise<T>, usable: (value: T) => boolean = () => true) {
  if ((fallbackUntil.get(source) ?? 0) > Date.now()) {
    try { return await fallback(); } catch (error) {
      if (isCancellation(error)) throw error;
      fallbackUntil.delete(source);
      return primary();
    }
  }
  let original: T;
  try {
    original = await primary();
  } catch (error) {
    if (isCancellation(error)) throw error;
    const value = await fallback().catch(failure => { throw isCancellation(failure) ? failure : error; });
    fallbackUntil.set(source, Date.now() + cooldownMs);
    return value;
  }
  if (usable(original)) return original;
  try {
    const value = await fallback();
    if (!usable(value)) return original;
    fallbackUntil.set(source, Date.now() + cooldownMs);
    return value;
  } catch (error) {
    if (isCancellation(error)) throw error;
    return original;
  }
}

export function withCspJarFallback(primary: Required<CspPortAdapter>, jar?: Required<CspPortAdapter>, nativeOnly = false): CspPortAdapter {
  function requireJar() {
    if (!jar) throw new Error('此条目来自 JAR，请重新启用对应 JVM 插件。');
    return jar;
  }

  function choose<T>(source: MovieSourceRecord, script: () => Promise<T>, native: () => Promise<T>, usable?: (value: T) => boolean) {
    if (nativeOnly) return native();
    return jar ? tryPort(source, script, native, usable) : script();
  }

  async function jarCategories(source: MovieSourceRecord) {
    return requireJar().getCategories(source);
  }

  async function equivalentJarDetail(source: MovieSourceRecord, work: WorkInfo) {
    const results = await requireJar().search(source, { keyword: work.title, page: 1 });
    const matches = results.items.filter(item => sameWork(work, item));
    if (matches.length !== 1) throw new Error('JAR 未返回唯一匹配的影片。');
    const detail = await requireJar().getDetail(source, matches[0]);
    if (!sameWork(work, detail)) throw new Error('JAR 返回的详情与当前影片不同。');
    return detail;
  }

  async function jarCategory(source: MovieSourceRecord, query: MovieQuery) {
    let categoryId = query.categoryId;
    if (categoryId) {
      const name = categoryNames.get(source)?.get(unmark(categoryId));
      const matches = name ? (await jarCategories(source)).filter(category => category.name === name) : [];
      if (matches.length !== 1) throw new Error('JAR 未返回匹配的分类。');
      categoryId = matches[0].id;
    }
    return categoryId;
  }

  return {
    getCapabilities: nativeOnly ? requireJar().getCapabilities : primary.getCapabilities,
    getCategories: async source => {
      const categoriesFromScript = async () => {
        const categories = await primary.getCategories(source);
        categoryNames.set(source, new Map(categories.map(category => [category.id, category.name])));
        return categories.map(category => ({ ...category, id: markScript(category.id) }));
      };
      return choose(source, categoriesFromScript,
        async () => (await jarCategories(source)).map(category => ({ ...category, id: markJar(category.id) })),
        categories => categories.length > 0);
    },
    getFilters: (source, category) => fromJar(category)
      ? requireJar().getFilters(source, unmark(category)) : primary.getFilters(source, unmark(category)),
    getCatalog: async (source, query) => {
      const categoryId = query.categoryId;
      const browseJar = async (categoryId?: string) => markList(await requireJar().getCatalog(source, { ...query, categoryId }), markJar);
      if (categoryId && fromJar(categoryId)) {
        return browseJar(unmark(categoryId));
      }
      const browse = async () => markList(await primary.getCatalog(source, { ...query, categoryId: categoryId && unmark(categoryId) }), markScript);
      if (Object.keys(query.filters ?? {}).length) return browse();
      const key = JSON.stringify([categoryId, query.categoryKey]);
      if ((query.page ?? 1) > 1) {
        const previous = catalogRoutes.get(source)?.get(key);
        if (previous) return browseJar(previous.categoryId);
        return nativeOnly ? browseJar(await jarCategory(source, query)) : browse();
      }
      let matchedCategory: string | undefined;
      const result = await choose(source, browse, async () => {
        matchedCategory = await jarCategory(source, query);
        return browseJar(matchedCategory);
      }, page => page.items.length > 0);
      rememberRoute(catalogRoutes, source, key, result.items.some(item => fromJar(item.id)) ? { categoryId: matchedCategory } : undefined);
      return result;
    },
    search: async (source, query) => {
      const key = query.keyword?.trim() ?? '';
      const fromScript = async () => markList(await primary.search(source, query), markScript);
      const fromNative = async () => markList(await requireJar().search(source, query), markJar);
      if ((query.page ?? 1) > 1) return nativeOnly || searchRoutes.get(source)?.get(key) ? fromNative() : fromScript();
      let native = false;
      const result = await choose(source, fromScript, async () => {
        const list = await fromNative();
        native = true;
        return list;
      });
      rememberRoute(searchRoutes, source, key, native);
      return result;
    },
    getDetail: async (source, item) => {
      const record = { ...item, id: unmark(item.id) };
      if (fromJar(item.id)) return markDetail(await requireJar().getDetail(source, record), markJar);
      const detailFromScript = async () => markDetail(await primary.getDetail(source, record), markScript);
      return choose(source, detailFromScript,
        async () => markDetail(await equivalentJarDetail(source, item), markJar), detail => detail.episodes.length > 0 || Boolean(detail.webPlaylist));
    },
    getPlayback: async (source, episode) => {
      const record = { ...episode, id: unmark(episode.id) };
      if (fromJar(episode.id)) return requireJar().getPlayback(source, record);
      const work = episodeWorks.get(episode);
      if (!work) {
        if (nativeOnly) throw new Error('请重新打开影片详情以加载 JAR 线路。');
        return primary.getPlayback(source, record);
      }
      return choose(source, () => primary.getPlayback(source, record), async () => {
        const detail = await equivalentJarDetail(source, work);
        const matches = alternateEpisodes(detail.episodes, record, [], parseWorkTitle(work.title).season ?? 1, true);
        for (const match of matches) {
          try { return await requireJar().getPlayback(source, match); } catch (error) {
            if (isCancellation(error)) throw error;
          }
        }
        throw new Error('JAR 未返回同一集的播放地址。');
      }, result => result.kind !== 'web-page' && Boolean(result.url));
    },
  };
}
