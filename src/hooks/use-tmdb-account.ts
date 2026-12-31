import { useEffect, useState, useSyncExternalStore } from 'react';
import { useIsFocused } from 'expo-router';
import { subscribeTmdbAccount, tmdbAccount, tmdbAccountRevision } from '@/services/tmdb';

export function useTmdbArtworkAccount() {
  const focused = useIsFocused();
  const revision = useSyncExternalStore(subscribeTmdbAccount, tmdbAccountRevision, tmdbAccountRevision);
  const [available, setAvailable] = useState<number>();

  useEffect(() => {
    if (!focused) return;
    let active = true;
    void tmdbAccount().then(status => {
      if (active) setAvailable(status === 'none' ? undefined : revision);
    });
    return () => { active = false; };
  }, [focused, revision]);

  return { focused, revision, enabled: available === revision };
}
