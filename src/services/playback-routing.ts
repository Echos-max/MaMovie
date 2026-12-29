import type { MovieDetail, MovieEpisode, MovieItem, PlaybackResult } from '../types/source-adapter';
import type { MovieSourceRecord } from '../types/subscription';
import { alternateEpisodes, episodeLineKey } from './episode-navigation';
import { parseWorkTitle, sameWork, workSearchTerms } from './movie-identity';
import { searchMoviesAcrossSources, type MovieSourceSection } from './movie-data';
import { getSourceMovieDetail, getSourcePlayback } from './source-adapter-runtime';

export interface AlternateSource {
  source: MovieSourceRecord;
  movie: MovieItem;
}

export interface ResolvedEpisode extends AlternateSource {
  episode: MovieEpisode;
  playback: Exclude<PlaybackResult, { kind: 'web-page' }>;
  triedLines: string[];
  triedSources: number[];
}

type Active = () => boolean;

function candidates(section: MovieSourceSection, work: MovieItem) {
  return section.items.filter(item => sameWork(work, item))
    .map(movie => ({ source: section.source, movie }));
}

export async function searchAlternates(work: MovieItem, active: Active, onUpdate: (options: AlternateSource[]) => void) {
  const options = new Map<string, AlternateSource>();
  for (const keyword of workSearchTerms(work).slice(0, 3)) {
    if (!active()) break;
    await searchMoviesAcrossSources({ keyword, page: 1, pageSize: 24 }, {
      active,
      includeSource: source => source.id !== work.sourceId,
      onSection: async section => {
        const previous = options.size;
        for (const option of candidates(section, work)) {
          options.set(JSON.stringify([option.source.id, option.movie.id]), option);
        }
        if (options.size > previous && active()) onUpdate([...options.values()]);
      },
    });
    if (options.size) break;
  }
  return [...options.values()];
}

async function tryLines(
  target: AlternateSource, episodes: MovieEpisode[], current: MovieEpisode,
  triedLines: string[], triedSources: number[], active: Active, acrossSources: boolean,
): Promise<ResolvedEpisode | undefined> {
  const tried = new Set(triedLines);
  if (!acrossSources) tried.add(episodeLineKey(current));
  const season = parseWorkTitle(target.movie.title).season ?? 1;
  for (const episode of alternateEpisodes(episodes, current, [...tried], season, acrossSources)) {
    if (!active()) return;
    tried.add(episodeLineKey(episode));
    try {
      const playback = await getSourcePlayback(target.source, episode);
      if (!active()) return;
      if (playback.kind === 'web-page' || !playback.url) continue;
      return { ...target, episode, playback, triedLines: [...tried], triedSources };
    } catch {
      // A broken line must not hide another line carrying the same episode.
    }
  }
}

export async function resolveAlternateSource(
  work: MovieItem, current: MovieEpisode, option: AlternateSource, active: Active, triedSources: number[] = [],
) {
  if (!active() || !sameWork(work, option.movie)) return;
  const detail = await getSourceMovieDetail(option.source, option.movie);
  const movie = {
    ...option.movie, title: detail.title || option.movie.title,
    aliases: detail.aliases ?? option.movie.aliases,
    year: detail.year || option.movie.year,
    posterUrl: detail.posterUrl || option.movie.posterUrl,
  };
  if (!sameWork(work, movie)) return;
  return tryLines({ ...option, movie }, detail.episodes, current, [], triedSources, active, true);
}

export async function resolveFallback(
  work: MovieItem, current: MovieEpisode, active: Active,
  local?: { source: MovieSourceRecord; detail: MovieDetail }, triedLines: string[] = [], triedSources: number[] = [],
): Promise<ResolvedEpisode | undefined> {
  if (local) {
    const sameSource = await tryLines({ source: local.source, movie: work }, local.detail.episodes,
      current, triedLines, triedSources, active, false);
    if (sameSource) return sameSource;
  }
  if (!active()) return;

  return findAlternative(work, active, triedSources, (option, running, excluded) =>
    resolveAlternateSource(work, current, option, running, excluded));
}

/** Enrich metadata-only results with a verified native playlist from an enabled source. */
export async function findPlayableCatalog(work: MovieItem, active: Active) {
  if (!active() || !work.title.trim()) return;
  return findAlternative(work, active, [], async (option, running) => {
    const detail = await getSourceMovieDetail(option.source, option.movie);
    const movie = { ...option.movie, title: detail.title || option.movie.title,
      year: detail.year || option.movie.year, aliases: detail.aliases ?? option.movie.aliases };
    if (!running() || !sameWork(work, movie) || !detail.episodes.length) return;
    const lines = new Set<string>();
    for (const episode of detail.episodes) {
      if (!running() || lines.size >= 3) break;
      const line = episodeLineKey(episode);
      if (lines.has(line)) continue;
      lines.add(line);
      try {
        const playback = await getSourcePlayback(option.source, episode);
        if (running() && playback.kind !== 'web-page' && playback.url) {
          return { ...option, movie, detail, firstLine: line };
        }
      } catch { /* A website-only line does not count as a native match. */ }
    }
  }, 12000);
}

function findAlternative<T>(work: MovieItem, active: Active, triedSources: number[],
  attempt: (option: AlternateSource, running: Active, excluded: number[]) => Promise<T | undefined>,
  timeoutMs = 24000): Promise<T | undefined> {
  const excluded = new Set([...triedSources, work.sourceId]);
  const checked = new Set<string>();
  // Resolve as soon as one source supplies a playable match. Other workers
  // discard late results and stop scheduling requests after the winner.
  return new Promise(resolve => {
    let done = false;
    const running = () => !done && active();
    const finish = (route?: T) => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      resolve(route);
    };
    const timeout = setTimeout(() => finish(), timeoutMs);
    const search = async () => {
      for (const keyword of workSearchTerms(work).slice(0, 3)) {
        if (!running()) break;
        await searchMoviesAcrossSources({ keyword, page: 1, pageSize: 24 }, {
          active: running,
          includeSource: source => !excluded.has(source.id),
          onSection: async section => {
            const options = candidates(section, work);
            const exact = work.year ? options.filter(option => option.movie.year === work.year) : [];
            const pool = exact.length ? exact : options;
            if (!running() || pool.length !== 1) return;
            const option = pool[0];
            const key = JSON.stringify([option.source.id, option.movie.id]);
            if (checked.has(key)) return;
            checked.add(key);
            try {
              const route = await attempt(option, running, [...excluded]);
              if (route && running()) finish(route);
            } catch {
              // The other search workers can still return a valid detail.
            }
          },
        });
      }
    };
    void search().then(() => finish(), () => finish());
  });
}
