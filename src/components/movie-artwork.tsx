import { Image } from 'expo-image';
import { useEffect, useState, type ReactNode } from 'react';
import type { ImageProps } from 'expo-image';
import type { WorkInfo } from '@/services/movie-identity';
import { fetchVodArtwork } from '@/services/tmdb';
import type { useTmdbArtworkAccount } from '@/hooks/use-tmdb-account';

type ArtworkAccount = ReturnType<typeof useTmdbArtworkAccount>;
type ArtworkProps = {
  style: ImageProps['style'];
  blurRadius?: number;
  placeholder?: (failed: boolean) => ReactNode;
  onArtworkDisplay?: (uri: string) => void;
};

function ImageWithFallback({ primary, fallback, style, placeholder, blurRadius, onArtworkDisplay }: ArtworkProps & { primary?: string; fallback?: string | null }) {
  const [failedPrimary, setFailedPrimary] = useState(false);
  const [failedFallback, setFailedFallback] = useState(false);
  const preferred = Boolean(primary && !failedPrimary);
  const uri = preferred ? primary : failedFallback ? undefined : fallback;
  if (!uri && placeholder) return placeholder(failedPrimary || failedFallback);
  return <Image style={style} source={uri ? { uri } : null} contentFit="cover" cachePolicy="memory-disk" blurRadius={blurRadius}
    onDisplay={uri && onArtworkDisplay ? () => onArtworkDisplay(uri) : undefined}
    recyclingKey={uri || ''} onError={() => preferred ? setFailedPrimary(true) : setFailedFallback(true)} />;
}

export function ArtworkImage(props: ArtworkProps & { primary?: string; fallback?: string | null }) {
  return <ImageWithFallback key={JSON.stringify([props.primary, props.fallback])} {...props} />;
}

export function MovieArtwork({ work, account, fallback, kind = 'poster', ...props }: ArtworkProps & {
  work: WorkInfo;
  account: ArtworkAccount;
  fallback?: string | null;
  kind?: 'poster' | 'backdrop';
}) {
  const { enabled, focused, revision } = account;
  const key = JSON.stringify([work.title, work.year, work.aliases, kind]);
  const [artwork, setArtwork] = useState<{ key: string; revision: number; url: string }>();

  useEffect(() => {
    if (!enabled || !focused) return;
    const controller = new AbortController();
    const [title, year, aliases, artworkKind] = JSON.parse(key) as [string, string | null, string[] | null, typeof kind];
    if (!title.trim()) return;
    void fetchVodArtwork({ title, year, aliases: aliases ?? undefined }, controller.signal, artworkKind).then(url => {
      if (!controller.signal.aborted) setArtwork({ key, revision, url });
    });
    return () => controller.abort();
  }, [enabled, focused, key, revision]);

  const primary = enabled && artwork?.key === key && artwork.revision === revision ? artwork.url : undefined;
  return <ArtworkImage primary={primary} fallback={fallback} {...props} />;
}
