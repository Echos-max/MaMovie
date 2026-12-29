import type { MovieEpisode } from '../types/source-adapter';
import { parseOrdinal } from './movie-identity';

export function findEpisode(episodes: MovieEpisode[], id?: string, name?: string, lineId?: string) {
  const line = lineId ? episodes.filter(episode => episodeLineKey(episode) === lineId) : episodes;
  return line.find(episode => episode.id === id && (!name || episode.name === name))
    ?? line.find(episode => episode.name === name)
    ?? line.find(episode => episode.id === id);
}

export function episodeLineKey(episode: MovieEpisode) {
  return episode.lineId || episode.lineName || 'default';
}

export function groupEpisodeLines(episodes: MovieEpisode[]) {
  const lines = new Map<string, { key: string; name: string; episodes: MovieEpisode[] }>();
  for (const episode of episodes) {
    const key = episodeLineKey(episode);
    const line = lines.get(key) ?? { key, name: episode.lineName || '线路 ' + (lines.size + 1), episodes: [] as MovieEpisode[] };
    line.episodes.push(episode);
    lines.set(key, line);
  }
  return [...lines.values()];
}

export function episodeSeasons(episodes: MovieEpisode[], defaultSeason = 1) {
  const groups = new Map<number, { episode: MovieEpisode; index: number; label: string }[]>();
  episodes.forEach((episode, index) => {
    const info = episodeCoordinates(episode.name, defaultSeason);
    const season = info?.season ?? defaultSeason;
    const entries = groups.get(season) ?? [];
    entries.push({ episode, index, label: info ? String(info.episode) + info.part : episode.name });
    groups.set(season, entries);
  });
  return groups;
}

function episodeLabel(episode: MovieEpisode) {
  return episode.name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function episodeCoordinates(name: string, defaultSeason = 1) {
  const label = name.normalize('NFKC').trim().toLowerCase();
  if (/(?:预告|花絮|彩蛋|番外|trailer|special|preview|幕后|解说)/i.test(label)) return null;
  const parsed = /^(?:(?:s(?:eason)?\s*|第\s*)([零〇一二两三四五六七八九十百\d]{1,4})\s*(?:季|(?=[ ._-]*ep?\d))[\s._-]*)?(?:第\s*|e(?:p(?:isode)?)?[ ._-]*)?([零〇一二两三四五六七八九十百\d]{1,5})\s*(?:集|话|話|期)?\s*(?:\(?([上中下])\)?)?(?:\s*[·:：].*)?$/.exec(label);
  if (!parsed) return null;
  const season = parsed[1] ? parseOrdinal(parsed[1]) : defaultSeason;
  const episode = parseOrdinal(parsed[2]);
  if (season === null || episode === null) return null;
  return { season, episode, part: parsed[3] ?? '' };
}

export function sameEpisode(a: string, b: string, season = 1) {
  const left = episodeCoordinates(a, season);
  const right = episodeCoordinates(b, season);
  if (!left || !right) return Boolean(a.trim()) && a.normalize('NFKC').trim().toLowerCase() === b.normalize('NFKC').trim().toLowerCase();
  return left.season === right.season && left.episode === right.episode && left.part === right.part;
}

export function alternateEpisodes(
  episodes: MovieEpisode[],
  current: MovieEpisode,
  excludedLines: readonly string[],
  season = 1,
  acrossSources = false,
) {
  const name = episodeLabel(current);
  if (!name) return [];
  const byLine = new Map<string, MovieEpisode[]>();
  for (const episode of episodes) {
    const key = episodeLineKey(episode);
    if ((!acrossSources && key === episodeLineKey(current)) || excludedLines.includes(key)) continue;
    const label = episodeLabel(episode);
    if (!sameEpisode(name, label, season)) continue;
    const line = byLine.get(key) ?? [];
    line.push(episode);
    byLine.set(key, line);
  }
  return [...byLine.values()].flatMap(matches => matches.length === 1 ? matches : []);
}

export function adjacentEpisode(episodes: MovieEpisode[], current: MovieEpisode, step: -1 | 1) {
  const line = episodes.filter(episode => episodeLineKey(episode) === episodeLineKey(current));
  const index = line.indexOf(current);
  return index < 0 ? undefined : line[index + step];
}
