import { useEffect, useRef, useState } from 'react';
import { Alert } from 'react-native';
import type { MovieDetail } from '@/types/source-adapter';
import { fetchVodMetadata, fetchVodSeason, type TmdbEpisode, type TmdbVodMetadata } from '@/services/tmdb';
import { useTmdbArtworkAccount } from './use-tmdb-account';

export function useVodMetadata(detail: MovieDetail | null, season: number) {
  const { enabled, focused, revision } = useTmdbArtworkAccount();
  const [refresh, setRefresh] = useState<{ target: MovieDetail }>();
  const usedRefresh = useRef<typeof refresh>(undefined);
  const [pending, setPending] = useState<{ target: MovieDetail; revision: number }>();
  const [scraped, setScraped] = useState<{ target: MovieDetail; revision: number; data: TmdbVodMetadata }>();
  const [episodes, setEpisodes] = useState<{ series: TmdbVodMetadata; season: number; data: TmdbEpisode[] }>();
  const metadata = enabled && scraped?.target === detail && scraped.revision === revision ? scraped.data : undefined;

  useEffect(() => {
    if (!detail || !focused) return;
    const controller = new AbortController();
    const { signal } = controller;
    const manual = refresh?.target === detail && refresh !== usedRefresh.current;
    if (!enabled && !manual) return;
    if (manual) usedRefresh.current = refresh;
    async function run(target: MovieDetail) {
      setPending({ target, revision });
      try {
        const data = await fetchVodMetadata(target.title, target.year, target.aliases, signal, !manual);
        if (!signal.aborted) setScraped({ target, revision, data });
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
  }, [detail, enabled, focused, refresh, revision]);

  useEffect(() => {
    if (!focused || metadata?.mediaType !== 'tv' || metadata.seasons?.every(item => item.season_number !== season)) return;
    const controller = new AbortController();
    void fetchVodSeason(metadata.id, season, controller.signal, true)
      .then(data => { if (!controller.signal.aborted) setEpisodes({ series: metadata, season, data }); })
      .catch(() => { /* Source episodes stay available when the season is missing. */ });
    return () => controller.abort();
  }, [focused, metadata, season]);

  return {
    metadata, scraping: Boolean(focused && pending?.target === detail && pending.revision === revision),
    episodeInfo: episodes && episodes.series === metadata && episodes.season === season ? episodes.data : [],
    scrapeDetails: () => { if (detail) setRefresh({ target: detail }); },
  };
}
