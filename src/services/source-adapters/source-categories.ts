import type { MovieCategory } from '../../types/source-adapter';

export function sourceCategories(values: MovieCategory[]): MovieCategory[] {
  const seen = new Set<string>();
  return values.filter(({ id, name }) => {
    if (!id || !name || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

export function categoryAliases(values: MovieCategory[]): Map<string, string> {
  const ids = new Map<string,string>();
  for (const [key, pattern] of [
    ['movie', /电影|影片/], ['series', /电视剧|连续剧|剧集|国产剧|美剧|韩剧|日剧/],
    ['anime', /动漫|动画|番剧/], ['east-asia', /日韩/], ['western', /欧美/],
  ] as const) {
    const found = values.find(value => pattern.test(value.name));
    if (found) ids.set(key, found.id);
  }
  // Exact IDs always take precedence over compatibility aliases.
  for (const value of values) ids.set(value.id, value.id);
  return ids;
}
