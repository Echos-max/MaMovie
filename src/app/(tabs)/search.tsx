import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  useWindowDimensions,
  Keyboard,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import {
  searchMoviesAcrossSources,
  searchMoviesInSource,
  type MovieSourceSection,
} from '@/services/movie-data';
import type { MovieItem } from '@/types/source-adapter';
import { groupMovieSources } from '@/services/movie-identity';
import { MovieArtwork } from '@/components/movie-artwork';
import { useTmdbArtworkAccount } from '@/hooks/use-tmdb-account';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassButton, GlassSurface } from '@/components/liquid-glass';
import { FormSheet } from '@/components/form-sheet';
import { listRecentSearches, rememberSearch, removeSearch } from '@/services/database';
import { listMovieSourcesWithCapability } from '@/services/source-library';
import { ui } from '@/constants/interface';

const HORIZONTAL_PADDING = 20;
const GRID_GAP = 10;
const PAGE_SIZE = 24;
type SearchScope = { label: string; subscriptionId?: number; sourceId?: number };
const allSources: SearchScope = { label: '所有影视源' };

export default function SearchScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ subscriptionId?: string }>();
  const artworkAccount = useTmdbArtworkAccount();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const gridWidth = width - insets.left - insets.right - HORIZONTAL_PADDING * 2;
  const columns = Math.max(2, Math.min(6, Math.floor((gridWidth + GRID_GAP) / 116)));
  const cardWidth = (gridWidth - GRID_GAP * (columns - 1)) / columns;
  const [keyword, setKeyword] = useState('');
  const [submittedKeyword, setSubmittedKeyword] = useState('');
  const [sections, setSections] = useState<MovieSourceSection[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [loadingSourceId, setLoadingSourceId] = useState<number | null>(null);
  const [hasSearched, setHasSearched] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [scope, setScope] = useState<SearchScope>(allSources);
  const [showScopes, setShowScopes] = useState(false);
  const [library, setLibrary] = useState<Awaited<ReturnType<typeof listMovieSourcesWithCapability>>>([]);
  const [libraryError, setLibraryError] = useState('');
  const [libraryLoading, setLibraryLoading] = useState(true);
  const generation = useRef(0);
  const searchActive = useRef(false);
  const mounted = useRef(false);

  useFocusEffect(useCallback(() => {
    let active = true;
    setLibraryLoading(true);
    setLibraryError('');
    void listMovieSourcesWithCapability('search').then(entries => {
      if (!active) return;
      setLibrary(entries);
      const id = Number(params.subscriptionId);
      const subscription = params.subscriptionId && entries.find(entry => entry.source.subscription_id === id);
      if (subscription) {
        generation.current++;
        searchActive.current = false;
        setIsSearching(false);
        setSections([]);
        setHasSearched(false);
        setScope({ subscriptionId: id, label: subscription.subscriptionName || '此订阅' });
        router.setParams({ subscriptionId: undefined });
      } else if (params.subscriptionId) {
        setLibraryError('此订阅没有可搜索的影视源。');
        router.setParams({ subscriptionId: undefined });
      }
    }).catch(() => {
      if (active) setLibraryError('无法读取可搜索的影视源。');
    }).finally(() => { if (active) setLibraryLoading(false); });
    return () => { active = false; };
  }, [params.subscriptionId, router]));

  useEffect(() => {
    mounted.current = true;
    void listRecentSearches().then(values => {
      if (mounted.current) setHistory(current => [...new Set([...current, ...values])].slice(0, 12));
    }).catch(() => {});
    return () => { mounted.current = false; };
  }, []);

  const scopeOptions = useMemo<SearchScope[]>(() => {
    const subscriptions = new Map<number, { heading: SearchScope; sources: SearchScope[] }>();
    for (const { source, subscriptionName } of library) {
      const row = subscriptions.get(source.subscription_id) ?? {
        heading: { subscriptionId: source.subscription_id, label: subscriptionName || '影视订阅' },
        sources: [],
      };
      row.sources.push({ sourceId: source.id, label: source.name });
      subscriptions.set(source.subscription_id, row);
    }
    return [allSources, ...[...subscriptions.values()].flatMap(row => [row.heading, ...row.sources])];
  }, [library]);

  const cancelSearch = () => {
    generation.current++;
    searchActive.current = false;
    setIsSearching(false);
    setLoadingSourceId(null);
  };
  const chooseScope = (next: SearchScope) => {
    if (next.subscriptionId !== scope.subscriptionId || next.sourceId !== scope.sourceId) {
      cancelSearch();
      setScope(next);
      setSections([]);
      setSearchError('');
      setHasSearched(false);
    }
    setShowScopes(false);
  };

  const clearHistory = (term?: string) => {
    setHistory(current => term === undefined ? [] : current.filter(value => value !== term));
    void removeSearch(term).catch(() => {});
  };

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
  const resultRows = useMemo(() => [
    ...merged.groups.map(group => ({ key: `group:${group.key}`, group })),
    ...sections.filter(section => section.error || section.hasMore || section.items.some(movie =>
      !merged.groupedItems.has(JSON.stringify([movie.sourceId, movie.id]))))
      .map(section => ({ key: `source:${section.source.id}`, section })),
  ], [merged, sections]);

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
        aliases: movie.aliases ? JSON.stringify(movie.aliases) : '',
        remarks: movie.remarks || '',
        detailUrl: movie.detailUrl || '',
      },
    });
  };

  const runSearch = async (value = keyword) => {
    const normalized = value.trim();
    if (!normalized || searchActive.current) return;

    Keyboard.dismiss();
    const request = ++generation.current;
    searchActive.current = true;
    const active = () => mounted.current && request === generation.current;
    setKeyword(normalized);
    setSubmittedKeyword(normalized);
    setSearchError('');
    setHasSearched(true);
    setIsSearching(true);
    setLoadingSourceId(null);
    setSections([]);
    setHistory((current) => [
      normalized,
      ...current.filter((item) => item.toLowerCase() !== normalized.toLowerCase()),
    ].slice(0, 12));
    void rememberSearch(normalized).catch(() => {});

    try {
      const result = await searchMoviesAcrossSources({
        keyword: normalized,
        page: 1,
        pageSize: PAGE_SIZE,
      }, {
        active,
        onProgress: setSections,
        includeSource: source => scope.sourceId !== undefined ? source.id === scope.sourceId :
          source.search_enabled !== 0 && (scope.subscriptionId === undefined || source.subscription_id === scope.subscriptionId),
      });
      if (!active()) return;
      setSections(result);
      if (result.length === 0) {
        setSearchError('这个范围内没有可搜索的影视源。请更换范围或检查片源状态。');
      }
    } catch (error) {
      if (!active()) return;
      setSections([]);
      setSearchError(error instanceof Error ? error.message : '搜索失败，请稍后重试。');
    } finally {
      if (active()) { searchActive.current = false; setIsSearching(false); }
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

      if (!mounted.current || request !== generation.current) return;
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
      if (!mounted.current || request !== generation.current) return;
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
    <View style={[styles.container, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <Text style={styles.title} accessibilityRole="header">全局搜索</Text>
      </View>

      <View style={styles.searchBar}>
        <GlassSurface radius={26} />
        <Ionicons name="search" size={20} color={ui.secondary} />
        <TextInput
          value={keyword}
          onChangeText={setKeyword}
          placeholder="输入影片名称"
          accessibilityLabel="搜索影片名称"
          placeholderTextColor={ui.secondary}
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
            <Ionicons name="close-circle" size={19} color={ui.secondary} />
          </TouchableOpacity>
        ) : null}
        <TouchableOpacity
          style={[styles.searchButton, !keyword.trim() && !isSearching && styles.searchButtonDisabled]}
          onPress={() => { if (isSearching) cancelSearch(); else void runSearch(); }}
          disabled={!keyword.trim() && !isSearching}
        >
          <Text style={styles.searchButtonText}>{isSearching ? '停止' : '搜索'}</Text>
        </TouchableOpacity>
      </View>

      <View style={styles.scopeBar}>
        <GlassButton accessibilityLabel={`搜索范围 ${scope.label}`} onPress={() => {
          Keyboard.dismiss();
          setShowScopes(true);
        }}>
          <Text numberOfLines={1} style={styles.scopeName}>{scope.label}</Text>
          <Ionicons name="chevron-down" size={14} color={ui.secondary} style={{ marginRight: 12 }} />
        </GlassButton>
      </View>

      <FlatList
        data={resultRows}
        keyExtractor={row => row.key}
        initialNumToRender={4}
        maxToRenderPerBatch={3}
        windowSize={3}
        style={styles.content}
        contentContainerStyle={styles.contentContainer}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        ListHeaderComponent={!hasSearched ? (
          <View style={styles.historySection}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>搜索历史</Text>
              {history.length > 0 ? (
                <TouchableOpacity onPress={() => clearHistory()}>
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
                  <Ionicons name="time-outline" size={19} color={ui.secondary} />
                  <Text style={styles.historyText}>{item}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => clearHistory(item)}
                  style={styles.historyRemove}
                  accessibilityLabel={`删除搜索记录 ${item}`}
                >
                  <Ionicons name="close" size={19} color={ui.secondary} />
                </TouchableOpacity>
              </View>
            )) : (
              <Text style={styles.mutedText}>{libraryError || '输入影片名称开始搜索。'}</Text>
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
                <ActivityIndicator color={ui.secondary} />
                <Text style={styles.mutedText}>正在搜索各个影视源…</Text>
              </View>
            ) : null}

            {searchError ? (
              <View style={styles.messageBox}>
                <Ionicons name="information-circle-outline" size={20} color={ui.secondary} />
                <Text style={styles.messageText}>{searchError}</Text>
              </View>
            ) : null}

            {!isSearching && sections.length > 0 && totalCount === 0 && failedSections.length === 0 ? (
              <View style={styles.emptyState}>
                <Ionicons name="film-outline" size={34} color={ui.secondary} />
                <Text style={styles.emptyTitle}>没有找到相关影片</Text>
                <Text style={styles.mutedText}>可以尝试更换关键词。</Text>
              </View>
            ) : null}

          </View>
        )}
        renderItem={({ item }) => {
          if ('group' in item) {
            const { group } = item;
            return (
              <View style={styles.sourceSection}>
                <View style={styles.sourceHeader}>
                  <MovieArtwork work={group.items[0]} account={artworkAccount} fallback={group.items[0].posterUrl} style={styles.groupPoster} />
                  <Text numberOfLines={2} style={styles.groupTitle}>{group.items[0].title}{group.items[0].year ? ' · ' + group.items[0].year : ''}</Text>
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
                    <Ionicons name="chevron-forward" color={ui.secondary} size={16} />
                  </TouchableOpacity>
                ))}
              </View>
            );
          }
          const { section } = item;
          return (
              <View style={styles.sourceSection}>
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
                      style={{ width: cardWidth }}
                      onPress={() => openMovie(movie)}
                      activeOpacity={0.82}
                    >
                      <View style={styles.posterWrap}>
                        <MovieArtwork work={movie} account={artworkAccount} fallback={movie.posterUrl} style={styles.poster}
                          placeholder={() => (
                          <View style={styles.posterPlaceholder}>
                            <Ionicons name="film-outline" size={30} color={ui.secondary} />
                          </View>
                        )} />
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
                      <ActivityIndicator size="small" color={ui.secondary} />
                    ) : (
                      <Text style={styles.loadMoreText}>加载更多</Text>
                    )}
                  </TouchableOpacity>
                ) : null}
              </View>
          );
        }}
        ListFooterComponent={<View style={{ height: 36 }} />}
      />
      {showScopes && <FormSheet title="搜索范围" onClose={() => setShowScopes(false)}>
        {libraryLoading && <ActivityIndicator color={ui.accent} />}
        {!!libraryError && <Text style={[styles.mutedText, styles.scopeName]}>{libraryError}</Text>}
        <FlatList data={scopeOptions} keyboardShouldPersistTaps="handled"
          keyExtractor={option => option.sourceId !== undefined ? 'source:' + option.sourceId :
            option.subscriptionId !== undefined ? 'subscription:' + option.subscriptionId : 'all'}
          renderItem={({ item }) => {
            const selected = item.subscriptionId === scope.subscriptionId && item.sourceId === scope.sourceId;
            return <TouchableOpacity style={[styles.scopeOption, item.sourceId !== undefined && styles.scopeSource]}
              accessibilityRole="button" accessibilityState={{ selected }} onPress={() => chooseScope(item)}>
              <Text style={styles.scopeOptionText}>{item.label}</Text>
              {selected && <Ionicons name="checkmark" size={20} color={ui.accent} />}
            </TouchableOpacity>;
          }} />
      </FormSheet>}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: ui.page },
  header: { paddingHorizontal: HORIZONTAL_PADDING, paddingBottom: 16 },
  title: { fontSize: 34, fontWeight: '700', color: ui.text },
  scopeBar: { flexDirection: 'row', paddingHorizontal: HORIZONTAL_PADDING, paddingBottom: 12 },
  scopeName: { marginHorizontal: 12, maxWidth: 240, fontSize: 14, fontWeight: '600', color: ui.text },
  scopeOption: { minHeight: 48, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 20,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: ui.separator, gap: 8 },
  scopeSource: { paddingLeft: 36 },
  scopeOptionText: { flex: 1, color: ui.text, fontSize: 15 },
  searchBar: {
    flexDirection: 'row', alignItems: 'center',
    marginHorizontal: HORIZONTAL_PADDING, minHeight: 50, borderRadius: 25,
    paddingLeft: 17, paddingRight: 6, marginBottom: 20,
  },
  input: { flex: 1, marginLeft: 9, fontSize: 15, height: 48, color: ui.text },
  clearInputButton: { paddingHorizontal: 5, paddingVertical: 8 },
  searchButton: {
    minWidth: 58, minHeight: 44, borderRadius: 22, alignItems: 'center',
    justifyContent: 'center', backgroundColor: ui.accentFill, paddingHorizontal: 12,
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
  sectionTitle: { fontSize: 17, color: ui.text, fontWeight: '700' },
  clearHistoryText: { fontSize: 13, color: ui.secondary },
  mutedText: { color: ui.secondary, fontSize: 13, lineHeight: 20 },
  historyItem: {
    minHeight: 48, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.separator, flexDirection: 'row', alignItems: 'center',
  },
  historyMain: { flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 12 },
  historyText: { marginLeft: 10, color: ui.text, fontSize: 14 },
  historyRemove: { padding: 10 },
  resultCount: { color: ui.secondary, fontSize: 12 },
  loadingRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 16 },
  messageBox: {
    flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12,
    backgroundColor: ui.fill, borderRadius: 10, marginBottom: 12,
  },
  messageText: { flex: 1, fontSize: 13, color: ui.secondary, lineHeight: 19 },
  emptyState: { alignItems: 'center', paddingVertical: 30, gap: 8 },
  emptyTitle: { fontSize: 15, color: ui.secondary, fontWeight: '600' },
  sourceSection: { marginBottom: 24 },
  sourceHeader: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingBottom: 10, marginBottom: 12, borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: ui.separator,
  },
  sourceName: { fontSize: 15, fontWeight: '700', color: ui.text },
  sourceCount: { fontSize: 12, color: ui.secondary },
  sourceError: { fontSize: 12, color: ui.danger, marginBottom: 10 },
  groupSource: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 8 },
  groupSourceText: { flex: 1, color: ui.text, fontSize: 14 },
  movieGrid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: GRID_GAP, rowGap: 15 },
  posterWrap: {
    width: '100%', aspectRatio: 2 / 3, backgroundColor: ui.fill,
    borderRadius: 8, overflow: 'hidden', position: 'relative',
  },
  poster: { width: '100%', height: '100%' },
  groupPoster: { width: 36, height: 54, borderRadius: 4, backgroundColor: ui.fill },
  groupTitle: { flex: 1, marginHorizontal: 8, fontSize: 15, fontWeight: '700', color: ui.text },
  posterPlaceholder: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  remarksBadge: {
    position: 'absolute', bottom: 5, left: 5, right: 5, paddingHorizontal: 5,
    paddingVertical: 3, borderRadius: 4, backgroundColor: 'rgba(0,0,0,0.65)',
  },
  remarksText: { color: '#fff', fontSize: 9 },
  movieTitle: { color: ui.text, fontSize: 12, fontWeight: '600', marginTop: 7, lineHeight: 17 },
  movieYear: { color: ui.secondary, fontSize: 11, marginTop: 2 },
  loadMoreButton: {
    alignSelf: 'center', minWidth: 110, minHeight: 36, marginTop: 14,
    paddingHorizontal: 18, borderRadius: 18, borderWidth: 1,
    borderColor: ui.fill, justifyContent: 'center', alignItems: 'center',
  },
  loadMoreText: { color: ui.secondary, fontSize: 12 },
});
