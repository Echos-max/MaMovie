import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Stack, useFocusEffect, useRouter } from 'expo-router';
import { ui } from '@/constants/interface';
import { Ionicons } from '@expo/vector-icons';
import { MovieArtwork } from '@/components/movie-artwork';
import { useTmdbArtworkAccount } from '@/hooks/use-tmdb-account';
import {
  clearWatchHistory, listWatchHistory, removeWatchHistory, type HistoryItem, type HistoryScope,
} from '@/services/database';

function timestamp(time: number) {
  const s = Math.max(0, Math.floor(time));
  return [s >= 3600 ? Math.floor(s / 3600) : null, Math.floor(s / 60) % 60, s % 60]
    .filter(n => n != null).map(n => String(n).padStart(2, '0')).join(':');
}

const tabs = [['all', '全部'], ['watching', '未看完'], ['completed', '已看完']] as const;

export default function HistoryScreen() {
  const router = useRouter();
  const artworkAccount = useTmdbArtworkAccount();
  const [scope, setScope] = useState<HistoryScope>('all');
  const [term, setTerm] = useState('');
  const [items, setItems] = useState<HistoryItem[]>([]);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const request = useRef(0);
  const load = useCallback(async (offset = 0) => {
    const id = ++request.current;
    setLoading(true);
    setError('');
    try {
      const page = await listWatchHistory(scope, term, offset);
      if (id !== request.current) return;
      setItems(previous => offset ? previous.concat(page.items) : page.items);
      setMore(page.hasMore);
    } catch {
      if (id === request.current) setError('无法读取本机观看历史，请重试。');
    } finally {
      if (id === request.current) setLoading(false);
    }
  }, [scope, term]);

  useFocusEffect(useCallback(() => {
    setItems([]);
    setMore(false);
    setLoading(true);
    const timer = setTimeout(() => void load(), term ? 180 : 0);
    return () => { clearTimeout(timer); request.current++; };
  }, [load, term]));

  function open(record: HistoryItem) {
    if (!record.available) return;
    router.push({ pathname: '/detail', params: {
      sourceId: String(record.source_id), movieId: record.movie_id, title: record.movie_title,
      posterUrl: record.poster_url || '', year: record.year || '', detailUrl: record.detail_url || '',
      episodeId: record.episode_id, episodeName: record.episode_name, lineId: record.line_id || '',
      resumePosition: String(record.completed ? 0 : record.current_time),
    } });
  }

  function confirmRemoval(item?: HistoryItem) {
    Alert.alert(item ? '删除这条观看记录？' : '清空全部观看历史？',
      item ? item.movie_title + ' · ' + item.episode_name + ' 的续播进度也将删除。'
        : '本机所有影片和分集的续播进度都将删除，包括筛选范围外的记录。此操作无法撤销。',
      [{ text: '取消', style: 'cancel' }, { text: item ? '删除' : '全部清空', style: 'destructive', onPress: async () => {
        try {
          if (item) await removeWatchHistory(item.id);
          else await clearWatchHistory();
          request.current += 1;
          setItems(previous => item ? previous.filter(record => record.id !== item.id) : []);
          if (!item) setMore(false);
          setLoading(false);
        } catch { Alert.alert('未能删除记录', '请稍后再试。'); }
      } }]);
  }

  return (
    <SafeAreaView style={styles.page} edges={['left', 'right', 'bottom']}>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button tintColor={ui.danger} disabled={!items.length} onPress={() => confirmRemoval()}>清空</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <TextInput autoCapitalize="none" clearButtonMode="while-editing" value={term} onChangeText={setTerm}
        accessibilityLabel="筛选观看记录" placeholder="搜索片名、分集或片源" placeholderTextColor={ui.secondary} style={styles.input} />
      <View style={styles.tabs}>
        {tabs.map(([key, title]) => (
          <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: scope === key }}
            style={[styles.tab, scope === key && styles.selected]} onPress={() => setScope(key)}>
            <Text style={scope === key ? styles.white : styles.link}>{title}</Text>
          </Pressable>
        ))}
      </View>
      <FlatList data={items} keyExtractor={item => String(item.id)} contentContainerStyle={styles.content}
        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" initialNumToRender={7} windowSize={7}
        ListEmptyComponent={!loading && !error ? <Text style={styles.empty}>{term || scope !== 'all'
          ? '没有符合条件的观看记录' : '播放后可以在这里查看进度'}</Text> : undefined}
        renderItem={({ item }) => {
          const pct = item.completed ? 1 : item.duration > 0 ? Math.min(1, item.current_time / item.duration) : 0;
          const date = new Date(item.updated_at);
          return (
            <View style={styles.row}>
              <Pressable onPress={() => open(item)} style={styles.item} accessibilityRole="button" disabled={!item.available}>
                <MovieArtwork work={{ title: item.movie_title, year: item.year }} account={artworkAccount}
                  fallback={item.poster_url} style={styles.poster}
                  placeholder={() => <View style={styles.poster}><Ionicons name="film-outline" color={ui.secondary} size={24} /></View>} />
                <View style={styles.body}>
                  <Text numberOfLines={1} style={styles.title}>{item.movie_title}</Text>
                  <Text numberOfLines={1} style={styles.sub}>{[item.source_name || '片源已移除', item.line_name, item.episode_name].filter(Boolean).join(' · ')}</Text>
                  <Text numberOfLines={1} style={styles.sub}>{item.completed ? '已看完' : timestamp(item.current_time) + (item.duration > 0 ? ' / ' + timestamp(item.duration) : '')}
                    {Number.isFinite(date.getTime()) ? ' · ' + date.toLocaleDateString() : ''}</Text>
                  {!item.available ? <Text style={styles.unavailable}>片源未启用或已移除</Text> :
                    <View style={styles.bar}><View style={[styles.progress, { width: `${pct * 100}%` }]} /></View>}
                </View>
              </Pressable>
              <Pressable style={styles.action} accessibilityLabel={`删除 ${item.movie_title} ${item.episode_name} 的记录`}
                onPress={() => confirmRemoval(item)}><Ionicons name="trash-outline" size={18} color={ui.secondary} /></Pressable>
            </View>
          );
        }}
        ListFooterComponent={loading ? <ActivityIndicator style={styles.action} color={ui.accent} /> : (more || error) ?
          <Pressable style={styles.action} onPress={() => void load(items.length)}><Text style={styles.link}>{error || '加载更多'}</Text></Pressable> : undefined} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: ui.page, paddingHorizontal: 16 },
  action: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  link: { color: ui.accent, fontSize: 14 },
  input: { color: ui.text, paddingHorizontal: 14, backgroundColor: ui.fill, minHeight: 44, borderRadius: 12 },
  tabs: { flexDirection: 'row', gap: 5, marginVertical: 12 },
  tab: { flex: 1, paddingVertical: 11, borderRadius: 11, alignItems: 'center' },
  selected: { backgroundColor: ui.selected },
  white: { color: ui.text, fontWeight: '700' },
  content: { paddingBottom: 28 },
  row: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.separator },
  item: { flexDirection: 'row', flex: 1, alignItems: 'center', gap: 13 },
  poster: { width: 62, height: 90, backgroundColor: ui.fill, borderRadius: 8, justifyContent: 'center', alignItems: 'center' },
  body: { flex: 1, gap: 6 },
  title: { color: ui.text, fontSize: 16, fontWeight: '600' },
  sub: { color: ui.secondary, fontSize: 12 },
  unavailable: { color: ui.warning, fontSize: 12 },
  bar: { height: 3, borderRadius: 2, backgroundColor: ui.fill, marginTop: 3 },
  progress: { height: 3, borderRadius: 2, backgroundColor: ui.accent },
  empty: { color: ui.secondary, textAlign: 'center', marginTop: 60 },
});
