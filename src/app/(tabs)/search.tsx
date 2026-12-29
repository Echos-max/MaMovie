import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Dimensions,
  Image,
  Keyboard,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import {
  searchMoviesAcrossSources,
  searchMoviesInSource,
  type MovieSourceSection,
} from '@/services/movie-data';
import type { MovieItem } from '@/types/source-adapter';
import { groupMovieSources } from '@/services/movie-identity';

const { width } = Dimensions.get('window');
const HORIZONTAL_PADDING = 20;
const GRID_GAP = 10;
const CARD_WIDTH = (width - HORIZONTAL_PADDING * 2 - GRID_GAP * 2) / 3;
const PAGE_SIZE = 24;

export default function SearchScreen() {
  const router = useRouter();
  const [keyword, setKeyword] = useState('');
  const [submittedKeyword, setSubmittedKeyword] = useState('');
  const [sections, setSections] = useState<MovieSourceSection[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [loadingSourceId, setLoadingSourceId] = useState<number | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState('');

  const totalCount = useMemo(
    () => sections.reduce((total, section) => total + section.items.length, 0),
    [sections],
  );
  const merged = useMemo(() => {
    const sources = new Map(sections.map(section => [section.source.id, section.source.name]));
    const groups = groupMovieSources(sections.flatMap(section => section.items));
    const groupedItems = new Set(groups.flatMap(group => group.items.map(movie => JSON.stringify([movie.sourceId, movie.id]))));
    return { sources, groups, groupedItems };
  }, [sections]);

  const failedSections = useMemo(
    () => sections.filter((section) => section.error),
    [sections],
  );

  const openMovie = (movie: MovieItem) => {
    Keyboard.dismiss();
    router.push({
      pathname: '/detail',
      params: {
        sourceId: String(movie.sourceId),
        movieId: movie.id,
        title: movie.title,
        posterUrl: movie.posterUrl || '',
        year: movie.year || '',
        remarks: movie.remarks || '',
        detailUrl: movie.detailUrl || '',
      },
    });
  };

  const generation = useRef(0);
  useEffect(() => () => { generation.current += 1; }, []);

  const runSearch = async (value = keyword) => {
    const normalized = value.trim();
    if (!normalized || isSearching) return;

    Keyboard.dismiss();
    const request = ++generation.current;
    const active = () => request === generation.current;
    setKeyword(normalized);
    setSubmittedKeyword(normalized);
    setSearchError('');
    setHasSearched(true);
    setIsSearching(true);
    setLoadingSourceId(null);
    setSections([]);
    setHistory((current) => [
      normalized,
      ...current.filter((item) => item !== normalized),
    ].slice(0, 12));

    try {
      const result = await searchMoviesAcrossSources({
        keyword: normalized,
        page: 1,
        pageSize: PAGE_SIZE,
      }, {
        active,
        onProgress: setSections,
      });
      if (!active()) return;
      setSections(result);
      if (result.length === 0) {
        setSearchError('没有已启用且声明支持搜索（searchable=1）的影视源。请检查订阅配置。');
      }
    } catch (error) {
      if (!active()) return;
      setSections([]);
      setSearchError(error instanceof Error ? error.message : '搜索失败，请稍后重试。');
    } finally {
      if (active()) setIsSearching(false);
    }
  };

  const loadMore = async (section: MovieSourceSection) => {
    if (!section.hasMore || loadingSourceId !== null || isSearching) return;

    const request = generation.current;
    setLoadingSourceId(section.source.id);
    try {
      const next = await searchMoviesInSource(section.source, {
        keyword: submittedKeyword,
        page: section.page + 1,
        pageSize: PAGE_SIZE,
      });

      if (request !== generation.current) return;
      setSections((current) => current.map((entry) => {
        if (entry.source.id === section.source.id && next.error) return { ...entry, error: next.error };
        if (entry.source.id !== section.source.id) return entry;
        const existing = new Set(entry.items.map((item) => `${item.sourceId}:${item.id}`));
        const uniqueNewItems = next.items.filter(
          (item) => !existing.has(`${item.sourceId}:${item.id}`),
        );
        return {
          ...next,
          hasMore: next.hasMore && uniqueNewItems.length > 0,
          items: [...entry.items, ...uniqueNewItems],
        };
      }));
    } catch (error) {
      if (request !== generation.current) return;
      setSections((current) => current.map((entry) => (
        entry.source.id === section.source.id
          ? { ...entry, error: error instanceof Error ? error.message : '加载更多失败。' }
          : entry
      )));
    } finally {
      if (request === generation.current) setLoadingSourceId(null);
    }
  };

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <View style={styles.header}>
        <Text style={styles.title}>全局搜索</Text>
        <Text style={styles.subtitle}>搜索所有已启用且支持搜索的影视源</Text>
      </View>

      <View style={styles.searchBar}>
        <Ionicons name="search" size={20} color="#888" />
        <TextInput
          value={keyword}
          onChangeText={setKeyword}
          placeholder="输入影片名称"
          placeholderTextColor="#999"
          style={styles.input}
          returnKeyType="search"
          onSubmitEditing={() => void runSearch()}
          clearButtonMode="while-editing"
          autoCorrect={false}
          autoCapitalize="none"
        />
        {keyword.length > 0 ? (
          <TouchableOpacity
            style={styles.clearInputButton}
            onPress={() => setKeyword('')}
            accessibilityLabel="清空搜索关键词"
          >
            <Ionicons name="close-circle" size={19} color="#999" />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[styles.searchButton, (!keyword.trim() || isSearching) && styles.searchButtonDisabled]}
          onPress={() => void runSearch()}
          disabled={!keyword.trim() || isSearching}
        >
          {isSearching
            ? <ActivityIndicator size="small" color="#fff" />
            : <Text style={styles.searchButtonText}>搜索</Text>}
        </TouchableOpacity>
      </View>

      <ScrollView
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        {!hasSearched ? (
          <View style={styles.historySection}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>搜索历史</Text>
              {history.length > 0 ? (
                <TouchableOpacity onPress={() => setHistory([])}>
                  <Text style={styles.clearHistoryText}>清空</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {history.length > 0 ? history.map((item) => (
              <View key={item} style={styles.historyItem}>
                <TouchableOpacity
                  style={styles.historyMain}
                  onPress={() => void runSearch(item)}
                >
                  <Ionicons name="time-outline" size={19} color="#777" />
                  <Text style={styles.historyText}>{item}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setHistory((current) => current.filter((entry) => entry !== item))}
                  style={styles.historyRemove}
                  accessibilityLabel={`删除搜索记录 ${item}`}
                >
                  <Ionicons name="close" size={19} color="#999" />
                </TouchableOpacity>
              </View>
            )) : (
              <Text style={styles.mutedText}>输入影片名称，搜索已启用的影视源。</Text>
            )}
          </View>
        ) : (
          <View style={styles.resultsSection}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>“{submittedKeyword}” 的搜索结果</Text>
              <Text style={styles.resultCount}>{totalCount} 部</Text>
            </View>

            {isSearching ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color="#555" />
                <Text style={styles.mutedText}>正在搜索各个影视源…</Text>
              </View>
            ) : null}

            {searchError ? (
              <View style={styles.messageBox}>
                <Ionicons name="information-circle-outline" size={20} color="#777" />
                <Text style={styles.messageText}>{searchError}</Text>
              </View>
            ) : null}

            {!isSearching && sections.length > 0 && totalCount === 0 && failedSections.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name="film-outline" size={34} color="#aaa" />
                <Text style={styles.emptyTitle}>没有找到相关影片</Text>
                <Text style={styles.mutedText}>可以尝试更换关键词。</Text>
              </View>
            ) : null}

            {merged.groups.map(group => (
              <View key={group.key} style={styles.sourceSection}>
                <View style={styles.sourceHeader}>
                  <Text style={styles.sourceName}>{group.items[0].title}{group.items[0].year ? ' · ' + group.items[0].year : ''}</Text>
                  <Text style={styles.sourceCount}>{group.sourceCount} 个来源</Text>
                </View>
                {group.items.map(movie => (
                  <TouchableOpacity
                    key={JSON.stringify([movie.sourceId, movie.id])}
                    style={styles.groupSource}
                    onPress={() => openMovie(movie)}
                  >
                    <Text style={styles.groupSourceText}>{merged.sources.get(movie.sourceId) ?? movie.sourceKey}</Text>
                    {movie.remarks ? <Text style={styles.sourceCount}>{movie.remarks}</Text> : null}
                    <Ionicons name="chevron-forward" color="#777" size={16} />
                  </TouchableOpacity>
                ))}
              </View>
            ))}

            {sections.filter(section => section.error || section.hasMore || section.items.some(movie =>
              !merged.groupedItems.has(JSON.stringify([movie.sourceId, movie.id])))).map((section) => (
              <View key={section.source.id} style={styles.sourceSection}>
                <View style={styles.sourceHeader}>
                  <Text style={styles.sourceName}>{section.source.name}</Text>
                  <Text style={styles.sourceCount}>
                    {section.error ? '请求失败' : `${section.items.length} 部`}
                  </Text>
                </View>

                {section.error ? (
                  <Text style={styles.sourceError}>{section.error}</Text>
                ) : null}

                <View style={styles.movieGrid}>
                  {section.items.filter(movie => !merged.groupedItems.has(JSON.stringify([movie.sourceId, movie.id]))).map((movie) => (
                    <TouchableOpacity
                      key={`${movie.sourceId}:${movie.id}`}
                      style={styles.movieCard}
                      onPress={() => openMovie(movie)}
                      activeOpacity={0.82}
                    >
                      <View style={styles.posterWrap}>
                        {movie.posterUrl ? (
                          <Image source={{ uri: movie.posterUrl }} style={styles.poster} />
                        ) : (
                          <View style={styles.posterPlaceholder}>
                            <Ionicons name="film-outline" size={30} color="#aaa" />
                          </View>
                        )}
                        {movie.remarks ? (
                          <View style={styles.remarksBadge}>
                            <Text style={styles.remarksText} numberOfLines={1}>{movie.remarks}</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.movieTitle} numberOfLines={2}>{movie.title}</Text>
                      {movie.year ? <Text style={styles.movieYear}>{movie.year}</Text> : null}
                    </TouchableOpacity>
                  ))}
                </View>

                {section.hasMore ? (
                  <TouchableOpacity
                    style={styles.loadMoreButton}
                    onPress={() => void loadMore(section)}
                    disabled={loadingSourceId !== null || isSearching}
                  >
                    {loadingSourceId === section.source.id ? (
                      <ActivityIndicator size="small" color="#555" />
                    ) : (
                      <Text style={styles.loadMoreText}>加载更多</Text>
                    )}
                  </TouchableOpacity>
                ) : null}
              </View>
            ))}
          </View>
        )}
        <View style={{ height: 36 }} />
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#FAFAFA' },
  header: { paddingTop: 58, paddingBottom: 18, alignItems: 'center' },
  title: { fontSize: 19, fontWeight: '700', color: '#171717' },
  subtitle: { marginTop: 6, fontSize: 12, color: '#888' },
  searchBar: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff',
    marginHorizontal: HORIZONTAL_PADDING, minHeight: 50, borderRadius: 25,
    paddingLeft: 17, paddingRight: 6, marginBottom: 20,
    borderWidth: 1, borderColor: '#EAEAEA',
  },
  input: { flex: 1, marginLeft: 9, fontSize: 15, height: 48, color: '#222' },
  clearInputButton: { paddingHorizontal: 5, paddingVertical: 8 },
  searchButton: {
    minWidth: 58, height: 38, borderRadius: 20, alignItems: 'center',
    justifyContent: 'center', backgroundColor: '#222', paddingHorizontal: 12,
  },
  searchButtonDisabled: { opacity: 0.45 },
  searchButtonText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  content: { flex: 1 },
  contentContainer: { paddingHorizontal: HORIZONTAL_PADDING, paddingBottom: 16 },
  historySection: { marginTop: 4 },
  resultsSection: { marginTop: 2 },
  sectionHeader: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    marginBottom: 13,
  },
  sectionTitle: { fontSize: 17, color: '#222', fontWeight: '700' },
  clearHistoryText: { fontSize: 13, color: '#888' },
  mutedText: { color: '#999', fontSize: 13, lineHeight: 20 },
  historyItem: {
    minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#EAEAEA', flexDirection: 'row', alignItems: 'center',
  },
  historyMain: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  historyText: { marginLeft: 10, color: '#444', fontSize: 14 },
  historyRemove: { padding: 10 },
  resultCount: { color: '#999', fontSize: 12 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 16 },
  messageBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12,
    backgroundColor: '#F0F0F0', borderRadius: 10, marginBottom: 12,
  },
  messageText: { flex: 1, fontSize: 13, color: '#666', lineHeight: 19 },
  emptyState: { alignItems: 'center', paddingVertical: 30, gap: 8 },
  emptyTitle: { fontSize: 15, color: '#555', fontWeight: '600' },
  sourceSection: { marginBottom: 24 },
  sourceHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingBottom: 10, marginBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E3E3E3',
  },
  sourceName: { fontSize: 15, fontWeight: '700', color: '#333' },
  sourceCount: { fontSize: 12, color: '#888' },
  sourceError: { fontSize: 12, color: '#A45B50', marginBottom: 10 },
  groupSource: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 8 },
  groupSourceText: { flex: 1, color: '#333', fontSize: 14 },
  movieGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: GRID_GAP, rowGap: 15 },
  movieCard: { width: CARD_WIDTH },
  posterWrap: {
    width: '100%', aspectRatio: 2 / 3, backgroundColor: '#E9E9E9',
    borderRadius: 8, overflow: 'hidden', position: 'relative',
  },
  poster: { width: '100%', height: '100%', resizeMode: 'cover' },
  posterPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  remarksBadge: {
    position: 'absolute', bottom: 5, left: 5, right: 5, paddingHorizontal: 5,
    paddingVertical: 3, borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.65)',
  },
  remarksText: { color: '#fff', fontSize: 9 },
  movieTitle: { color: '#292929', fontSize: 12, fontWeight: '600', marginTop: 7, lineHeight: 17 },
  movieYear: { color: '#999', fontSize: 11, marginTop: 2 },
  loadMoreButton: {
    alignSelf: 'center', minWidth: 110, minHeight: 36, marginTop: 14,
    paddingHorizontal: 18, borderRadius: 18, borderWidth: 1,
    borderColor: '#D8D8D8', justifyContent: 'center', alignItems: 'center',
  },
  loadMoreText: { color: '#666', fontSize: 12 },
});
