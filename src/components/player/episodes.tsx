import React, { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, View } from 'react-native';
import { EpisodeGrid } from '@/components/episode-grid';
import { episodeLineKey, episodeSeasons, groupEpisodeLines, sameEpisode } from '@/services/episode-navigation';
import type { MovieEpisode } from '@/types/source-adapter';
import { Chip, panel, PlayerPanel } from './panel';

type Data = { episodes: MovieEpisode[]; current?: MovieEpisode };

export function PlayerEpisodes({ load, close, select, defaultSeason }: {
  load: () => Promise<Data>;
  close: () => void;
  select: (entry: MovieEpisode, keepPosition: boolean) => Promise<void>;
  defaultSeason: number;
}) {
  const [getData] = useState(() => load);
  const [context, setContext] = useState<Data>();
  const [failed, setFailed] = useState('');
  const [busy, setBusy] = useState(false);
  const [lineKey, setLineKey] = useState<string>();
  const [season, setSeason] = useState<number>();
  const [reverse, setReverse] = useState(false);
  useEffect(() => {
    let active = true;
    void getData().then(data => {
      if (active) setContext(data);
    }).catch(error => { if (active) setFailed(error instanceof Error ? error.message : '无法获取剧集。'); });
    return () => { active = false; };
  }, [getData]);

  const current = context?.current;
  const lines = groupEpisodeLines(context?.episodes ?? []);
  const key = lineKey ?? (current && episodeLineKey(current));
  const line = lines.find(entry => entry.key === key) ?? lines[0];
  const groups = episodeSeasons(line?.episodes ?? [], defaultSeason);
  const match = current && line?.episodes.find(entry => sameEpisode(current.name, entry.name, defaultSeason));
  const selected = match ? line.episodes.indexOf(match) : -1;
  const playingSeason = [...groups].find(([,items]) => items.some(item => item.index === selected))?.[0];
  const activeSeason = season !== undefined && groups.has(season) ? season : playingSeason ?? [...groups.keys()][0];
  const entries = groups.get(activeSeason) ?? [];
  async function choose(entry: MovieEpisode) {
    if (busy) return;
    if (current === entry) { close(); return; }
    setBusy(true);
    setFailed('');
    try {
      await select(entry, Boolean(current && sameEpisode(current.name, entry.name, defaultSeason)));
      close();
    } catch (error) {
      setFailed(error instanceof Error ? error.message : '无法切换剧集。');
    } finally { setBusy(false); }
  }
  return <PlayerPanel title={current ? '正在播放 · ' + current.name : '选集与线路'} close={close}>
    {!!failed && <Text style={panel.error}>{failed}</Text>}
    {(!context && !failed || busy) && <ActivityIndicator color="#fff" />}
    {!!context && !lines.length && <Text style={panel.help}>该影片没有返回可用的剧集。</Text>}
    {line && <>
      <ScrollView horizontal style={{ flexGrow: 0 }} contentContainerStyle={{ gap: 8, paddingVertical: 4 }}>
        {lines.map(item => <Chip key={item.key} active={item.key === line.key}
          text={item.name} onPress={() => { setLineKey(item.key); setSeason(undefined); }} />)}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 4, gap: 10 }}>
        <ScrollView horizontal contentContainerStyle={{ gap: 6, alignItems: 'center' }}>
          {groups.size > 1 && [...groups.keys()].map(value => <Chip key={value}
            text={value === 0 ? '特别篇' : `第 ${value} 季`} active={value === activeSeason} onPress={() => setSeason(value)} />)}
          <Text style={panel.help}>共 {entries.length} 集</Text>
        </ScrollView>
        {match && current !== match && <Chip text={'切至 ' + match.name} disabled={busy} onPress={() => void choose(match)} />}
        <Chip text={reverse ? '倒序' : '正序'} onPress={() => setReverse(value => !value)} />
      </View>
      <EpisodeGrid key={JSON.stringify([line.key, activeSeason, reverse])}
        entries={reverse ? [...entries].reverse() : entries} current={selected}
        onSelect={index => void choose(line.episodes[index])} />
    </>}
  </PlayerPanel>;
}
