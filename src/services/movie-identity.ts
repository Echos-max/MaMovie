import type { MovieItem } from '../types/source-adapter';

export function parseOrdinal(value: string) {
  if (/^\d{1,4}$/.test(value)) return Number(value);
  if (!/^[零〇一二两三四五六七八九十百]{1,6}$/.test(value)) return null;
  let total = 0;
  let digit = 0;
  for (const part of value.replace(/两/g, '二').replace(/〇/g, '零')) {
    if (part === '十' || part === '百') {
      total += (digit || 1) * (part === '十' ? 10 : 100);
      digit = 0;
    } else {
      digit = digit * 10 + '零一二三四五六七八九'.indexOf(part);
    }
  }
  return total + digit;
}

const seasonSuffix = /(?:第\s*([零〇一二两三四五六七八九十百\d]+)\s*季|(?:\bseason\s*|(?:[. _-]+|\b)s)(\d{1,2}))$/i;
const technicalSuffix = /\s*[\[【(（]\s*(?:[248]k|[127]\d{2,3}p|蓝光|高清|超清|完整版|国语(?:版)?|粤语(?:版)?|中字|双语|更新至\s*\d+集|全\s*\d+集|完结|HDR(?:10\+?)?)\s*[\]】)）]\s*$/i;

export function parseWorkTitle(title: string) {
  let base = title.normalize('NFKC').replace(/\s+/g, ' ').trim();
  let season: number | null = null;
  let year = '';
  for (let count = 0; count < 5; count++) {
    const cleaned = base.replace(technicalSuffix, '').trim();
    const date = cleaned.match(/\s*[\[【(]((?:18|19|20)\d{2})[\]】)]$/);
    const match = cleaned.match(seasonSuffix);
    if (match && match.index && season === null) {
      season = parseOrdinal(match[1] ?? match[2]);
      base = cleaned.slice(0, match.index).trim();
    } else if (date && date.index && !year) {
      year = date[1];
      base = cleaned.slice(0, date.index).trim();
    } else if (base !== cleaned) {
      base = cleaned;
    } else break;
  }
  return { base: base || title.trim(), season, year };
}

export function movieIdentity(title: string, year?: string | null) {
  const work = parseWorkTitle(title);
  if (!work.base) return null;
  const releaseYear = year?.trim().match(/^(?:18|19|20)\d{2}$/)?.[0] ?? work.year;
  return JSON.stringify([work.base.toLowerCase(), work.season ?? 1, releaseYear]);
}

export function readMovieAliases(record: Record<string, unknown>) {
  const names = [record.vod_sub, record.aliases, record.alias, record.original_title, record.original_name]
    .flatMap(value => Array.isArray(value) ? value : [value])
    .flatMap(value => typeof value === 'string' ? value.split(/[,，、|／/;；]/) : [])
    .map(name => name.trim())
    .filter(name => name && name.length <= 128 && !/^(?:未知|暂无|无|-|null)$/i.test(name));
  const aliases = [...new Set(names)].slice(0, 12);
  return aliases.length ? { aliases } : {};
}

export type WorkInfo = { title: string; year?: string | null; aliases?: string[] };

export function movieAliasesFromRoute(value?: string) {
  if (!value || value.length > 4096) return;
  try {
    const aliases = JSON.parse(value);
    return Array.isArray(aliases) ? readMovieAliases({ aliases }).aliases : undefined;
  } catch {
    return;
  }
}

export function readMovieFields(row: Record<string, unknown>) {
  const field = (value: unknown) => typeof value === 'string'
    ? value.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 1024) : '';
  const names = (value: unknown) => [...new Set((Array.isArray(value) ? value : [value])
    .flatMap(item => field(item).split(/[,，、|／/;；]/))
    .map(item => item.trim()).filter(item => item && !/^(?:未知|暂无|无|-|null)$/i.test(item)))].slice(0, 32);
  const actors = names(row.vod_actor ?? row.actor ?? row.actors);
  const directors = names(row.vod_director ?? row.director ?? row.directors);
  const genres = names(row.vod_class ?? row.type_name ?? row.genres);
  const region = field(row.vod_area ?? row.area);
  const language = field(row.vod_lang ?? row.lang);
  const remarks = field(row.vod_remarks ?? row.remarks);
  const rating = Number(row.vod_score ?? row.vod_douban_score);
  return {
    ...(actors.length ? { actors } : {}),
    ...(directors.length ? { directors } : {}),
    ...(genres.length ? { genres } : {}),
    ...(region ? { region } : {}),
    ...(language ? { language } : {}),
    ...(remarks ? { remarks } : {}),
    ...(rating > 0 && rating <= 10 ? { rating } : {}),
  };
}

export function workSearchTerms(movie: WorkInfo) {
  return [...new Set([movie.title, ...(movie.aliases ?? [])].map(name => parseWorkTitle(name).base).filter(Boolean))];
}

export function sameWork(left: WorkInfo, right: WorkInfo) {
  const a = parseWorkTitle(left.title);
  const b = parseWorkTitle(right.title);
  const yearA = left.year || a.year;
  const yearB = right.year || b.year;
  if (yearA && yearB && yearA !== yearB) return false;
  if ((a.season ?? 1) !== (b.season ?? 1)) return false;
  const names = new Set(workSearchTerms(left).map(name => name.toLowerCase()));
  return workSearchTerms(right).some(name => names.has(name.toLowerCase()));
}

export function groupMovieSources(items: MovieItem[]) {
  const indexes = new Map<string, Set<MovieItem>>();
  const seen = new Set<string>();
  for (const movie of items) {
    const id = JSON.stringify([movie.sourceId, movie.id]);
    if (seen.has(id)) continue;
    seen.add(id);
    const work = parseWorkTitle(movie.title);
    const keys = workSearchTerms(movie).map(name =>
      JSON.stringify([name.toLowerCase(), work.season ?? 1, movie.year || work.year]));
    const groups = keys.map(key => indexes.get(key)).filter(group => group !== undefined);
    const group = groups[0] ?? new Set<MovieItem>();
    group.add(movie);
    // A unique explicit alias can join results from a later source. Never
    // bridge two previously distinct groups through an ambiguous alias.
    if (groups.some(other => other !== group)) {
      group.delete(movie);
      continue;
    }
    for (const key of keys) indexes.set(key, group);
  }
  const groups = new Set(indexes.values());
  return [...groups].flatMap(group => {
    const items = [...group];
    const sourceCount = new Set(items.map(item => item.sourceId)).size;
    const first = items[0];
    const key = movieIdentity(first.title, first.year);
    return sourceCount > 1 && key ? [{ key, sourceCount, items }] : [];
  });
}

