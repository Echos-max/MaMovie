import { groupMovieSources, parseWorkTitle } from './movie-identity';
import type { MovieSourceSection } from './movie-data';
import type { MovieItem } from '../types/source-adapter';

type Group = ReturnType<typeof groupMovieSources>[number];
export type SearchRow =
  | { key: string; type: 'group'; group: Group }
  | { key: string; type: 'header'; section: MovieSourceSection }
  | { key: string; type: 'grid'; movies: MovieItem[] }
  | { key: string; type: 'more'; section: MovieSourceSection };

export function mergeSearchPage(previous: MovieSourceSection, page: MovieSourceSection): MovieSourceSection {
  if (page.source.id !== previous.source.id) return previous;
  if (page.error) return { ...previous, error: page.error };
  if (!previous.items.length) return page;
  const seen = new Set(previous.items.map(item => item.id));
  const fresh = page.items.filter(item => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
  return { ...page, items: previous.items.concat(fresh), hasMore: page.hasMore && fresh.length > 0 };
}

/** Keep posters in virtualized rows. Count each merged work once and never collapse two releases of the same name. */
export function searchRows(sections: MovieSourceSection[], columns: number, query: string, onlySource: number | null) {
  const filtered = onlySource === null ? sections : sections.filter(section => section.source.id === onlySource);
  const groups = onlySource === null ? groupMovieSources(filtered.flatMap(section => section.items)) : [];
  const names = new Map(filtered.map(section => [section.source.id, section.source.name]));
  const matches = parseWorkTitle(query).base.toLowerCase();
  const rows: SearchRow[] = [];
  const grouped = new Set<MovieItem>();
  let total = 0;
  const priority = (item: MovieItem) => parseWorkTitle(item.title).base.toLowerCase() === matches ? 1 : 0;
  for (const group of groups.sort((a, b) => priority(b.items[0]) - priority(a.items[0]))) {
    rows.push({ type: 'group', key: 'group-' + group.key, group });
    for (const movie of group.items) grouped.add(movie);
  }
  const size = Math.max(1, Math.floor(columns) || 1);
  for (const section of filtered) {
    const key = String(section.source.id);
    total += section.items.length;
    const movies = section.items.filter(movie => !grouped.has(movie));
    if (!movies.length && !section.hasMore && !section.error) continue;
    rows.push({ type: 'header', key: 'source-' + key, section });
    for (let i = 0; i < movies.length; i += size) {
      rows.push({ type: 'grid', key: key + '-' + i, movies: movies.slice(i, i + size) });
    }
    if (section.hasMore || section.error) rows.push({ type: 'more', key: 'more-' + key, section });
  }
  return { rows, names, total, count: total - grouped.size + groups.length, merged: groups.length,
    failures: filtered.filter(s => s.error).length };
}
