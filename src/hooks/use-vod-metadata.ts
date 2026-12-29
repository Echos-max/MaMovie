import { useEffect, useState } from 'react';
import { Alert } from 'react-native';
import type { MovieDetail } from '@/types/source-adapter';
import { fetchVodMetadata, fetchVodSeason, tmdbAccount, type TmdbEpisode, type TmdbVodMetadata } from '@/services/tmdb';

export function useVodMetadata(detail: MovieDetail | null, season: number) {
  const [refresh, setRefresh] = useState<{ target: MovieDetail }>();
  const [pending, setPending] = useState<MovieDetail>();
  const [scraped, setScraped] = useState<{ target: MovieDetail; data: TmdbVodMetadata }>();
  const [episodes, setEpisodes] = useState<{ series: TmdbVodMetadata; season: number; data: TmdbEpisode[] }>();
  const metadata = scraped?.target === detail ? scraped?.data : undefined;

  useEffect(() => {
    if (!detail) return;
    const controller = new AbortController();
    const { signal } = controller;
    const manual = refresh?.target === detail;
    async function run(target: MovieDetail) {
      try {
        if (!manual && (await tmdbAccount()) === 'none') return;
        if (signal.aborted) return;
        setPending(target);
        const data = await fetchVodMetadata(target.title, target.year, target.aliases, signal);
        if (!signal.aborted) setScraped({ target, data });
      } catch (error) {
        if (manual && !signal.aborted) {
          Alert.alert('未能获取影视资料', error instanceof Error ? error.message : '请稍后重试。');
        }
      } finally {
        if (!signal.aborted) setPending(undefined);
      }
    }
    void run(detail);
    return () => controller.abort();
  }, [detail, refresh]);

  useEffect(() => {
    if (metadata?.mediaType !== 'tv' || metadata.seasons?.every(item => item.season_number !== season)) return;
    const controller = new AbortController();
    void fetchVodSeason(metadata.id, season, controller.signal)
      .then(data => { if (!controller.signal.aborted) setEpisodes({ series: metadata, season, data }); })
      .catch(() => { /* Source episodes stay available when the season is missing. */ });
    return () => controller.abort();
  }, [metadata, season]);

  return {
    metadata, scraping: pending === detail,
    episodeInfo: episodes && episodes.series === metadata && episodes.season === season ? episodes.data : [],
    scrapeDetails: () => { if (detail && pending !== detail) setRefresh({ target: detail }); },
  };
}
