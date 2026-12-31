import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  FlatList,
  useWindowDimensions,
} from 'react-native';
import { groupSourceEntries, sourceLibraryVersion } from '../../services/source-library';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import type { MovieCategory, MovieCategoryId } from '../../types/source-adapter';
import { MovieArtwork } from '@/components/movie-artwork';
import { useTmdbArtworkAccount } from '@/hooks/use-tmdb-account';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassButton } from '@/components/liquid-glass';
import { ui } from '@/constants/interface';
import {
  listCategorySources,
  loadMovieCategoriesForSource,
  loadMovieFiltersForSource,
  loadMovieCatalogForSource,
} from '../../services/movie-data';

export default function DiscoverScreen() {
  const router = useRouter();
  const artworkAccount = useTmdbArtworkAccount();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const gridWidth = width - insets.left - insets.right - 40;
  const columns = Math.max(2, Math.min(6, Math.floor((gridWidth + 10) / 116)));
  const cardWidth = (gridWidth - (columns - 1) * 10) / columns;

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [sourceEntries, setSourceEntries] = useState<Awaited<ReturnType<typeof listCategorySources>>>([]);
  const sourceGroups = useMemo(() => groupSourceEntries(sourceEntries), [sourceEntries]);
  const [selectedSourceId, setSelectedSourceId] = useState<number | null>(null);
  const [activeCategoryId, setActiveCategoryId] = useState<MovieCategoryId>('')
  const [categoryMenu, setCategoryMenu] = useState<{sourceKey:string;categories:MovieCategory[]}>({sourceKey:'',categories:[]});

  const [filterDefinitions, setFilterDefinitions] = useState<Awaited<ReturnType<typeof loadMovieFiltersForSource>>>([]);
  const [filterValues, setFilterValues] = useState<Record<string, string>>({});
  const [categoryReadyKey, setCategoryReadyKey] = useState('');

  const [movies, setMovies] = useState<Awaited<ReturnType<typeof loadMovieCatalogForSource>>['items']>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [catalogError, setCatalogError] = useState('');

  const libraryVersion = useRef('');
  const requestTokenRef = useRef(0);
  const loadingMoreRef = useRef(false);

  const selectedEntry = sourceEntries.find(
    (entry) => entry.source.id === selectedSourceId,
  );

  const selectedSource = selectedEntry?.source;
  const sourceKey = selectedSource ? JSON.stringify([selectedSource.id,selectedSource.subscription_synced_at,selectedSource.script_override_revision]) : '';
  const categories = categoryMenu.sourceKey === sourceKey ? categoryMenu.categories : [];
  const readyKey = JSON.stringify([sourceKey, activeCategoryId]);
  const catalogSupported = Boolean(
    selectedEntry &&
    selectedEntry.runtime.adapterRegistered &&
    selectedEntry.capabilities.catalog.status === 'supported',
  );

  useFocusEffect(React.useCallback(() => {
    let cancelled = false;

    const loadSources = async () => {
      try {
        const entries = await listCategorySources();
        if (cancelled) return;

        const version = sourceLibraryVersion(entries);
        if (version !== libraryVersion.current) {
          libraryVersion.current = version;
          setSourceEntries(entries);
        }

        setSelectedSourceId((currentId) => {
          if (currentId !== null && entries.some((entry) => entry.source.id === currentId)) {
            return currentId;
          }

          const supportedEntry = entries.find(
            (entry) =>
              entry.runtime.adapterRegistered &&
              entry.capabilities.catalog.status === 'supported',
          );

          return supportedEntry?.source.id ?? entries[0]?.source.id ?? null;
        });
      } catch (error) {
        if (!cancelled) {
          setCatalogError(error instanceof Error ? error.message : '读取影视源失败');
        }
      }
    };

    void loadSources();

    return () => {
      cancelled = true;
    };
  }, []));

  // One category-menu request per source/configuration; a previous source cannot update this menu.
  useEffect(() => {
    let cancelled = false;
    ++requestTokenRef.current;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setCategoryMenu({ sourceKey:'', categories:[] });
      setActiveCategoryId('');
      setCategoryReadyKey('');
      setFilterDefinitions([]);
      setFilterValues({});
      setMovies([]);
      setHasMore(false);
      setIsLoading(false);
      setIsLoadingMore(false);
      loadingMoreRef.current = false;
      setCatalogError('');
      if (!selectedEntry) return;
      if (!catalogSupported) {
        setCatalogError(selectedEntry.capabilities.catalog.reason || '此影视源的目录能力尚未接入');
        return;
      }
      setIsLoading(true);
      await loadMovieCategoriesForSource(selectedEntry.source).then(menu => {
        if (cancelled) return;
        setCategoryMenu({sourceKey, categories:menu});
        setActiveCategoryId(menu[0]?.id ?? '');
        if (!menu.length) setCategoryReadyKey(JSON.stringify([sourceKey,'']));
      }).catch(error => {
        if (!cancelled) setCatalogError(error instanceof Error ? error.message : '加载分类失败');
      }).finally(() => { if (!cancelled) setIsLoading(false); });
    })();
    return () => { cancelled = true; };
  }, [selectedEntry, sourceKey, catalogSupported]);

  useEffect(() => {
    let cancelled = false;
    ++requestTokenRef.current;
    if (!selectedEntry || !catalogSupported || !activeCategoryId || categoryMenu.sourceKey !== sourceKey
      || !categoryMenu.categories.some(category => category.id === activeCategoryId)) return;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;
      setCategoryReadyKey('');
      setFilterDefinitions([]);
      setFilterValues({});
      setMovies([]);
      setPage(1);
      setHasMore(false);
      setIsLoadingMore(false);
      loadingMoreRef.current = false;
      setCatalogError('');
      setIsLoading(true);
      await loadMovieFiltersForSource(selectedEntry.source, activeCategoryId).then(definitions => {
        if (cancelled) return;
        const initialValues: Record<string,string> = {};
        for (const definition of definitions) initialValues[definition.id] =
          (definition.options.find(option => option.value === '') ?? definition.options[0])?.value ?? '';
        setFilterDefinitions(definitions);
        setFilterValues(initialValues);
        setCategoryReadyKey(readyKey);
      }).catch(() => {
        // Filters are optional. An unavailable filter service should not block the catalog.
        if (!cancelled) setCategoryReadyKey(readyKey);
      });
    })();
    return () => { cancelled = true; };
  }, [selectedEntry, sourceKey, categoryMenu, activeCategoryId, readyKey, catalogSupported]);

  useEffect(() => {
    let cancelled = false;
    const requestToken = ++requestTokenRef.current;

    const loadCatalog = async () => {
      if (!selectedEntry || !catalogSupported) return;

      const expectedReadyKey = readyKey;
      if (categoryMenu.sourceKey !== sourceKey || categoryReadyKey !== expectedReadyKey) return;

      setIsLoading(true);
      setIsLoadingMore(false);
      loadingMoreRef.current = false;
      setMovies([]);
      setPage(1);
      setHasMore(false);
      setCatalogError('');

      const apiFilters = Object.fromEntries(
        Object.entries(filterValues).filter(([, value]) => value !== ''),
      );

      try {
        const result = await loadMovieCatalogForSource(selectedEntry.source, {
          categoryId: activeCategoryId || undefined,
          filters: apiFilters,
          page: 1,
          pageSize: 24,
        });

        if (cancelled || requestToken !== requestTokenRef.current) return;

        setMovies(result.items);
        setPage(result.page);
        setHasMore(result.hasMore);

        if (result.error) {
          setCatalogError(result.error);
        }
      } catch (error) {
        if (!cancelled && requestToken === requestTokenRef.current) {
          setCatalogError(error instanceof Error ? error.message : '加载影视目录失败');
        }
      } finally {
        if (!cancelled && requestToken === requestTokenRef.current) {
          setIsLoading(false);
        }
      }
    };

    void loadCatalog();

    return () => {
      cancelled = true;
    };
  }, [
    selectedEntry,
    activeCategoryId,
    categoryReadyKey,
    categoryMenu.sourceKey,
    sourceKey,
    readyKey,
    catalogSupported,
    filterValues,
  ]);

  const handleSourceSelect = (sourceId: number) => {
    setSelectedSourceId(sourceId);
    if (sourceId !== selectedSourceId) {
      ++requestTokenRef.current;
      setActiveCategoryId('');
      setCategoryReadyKey('');
      setMovies([]);
    }
    setIsMenuOpen(false);
  };

  const handleFilterSelect = (filterId: string, label: string) => {
    const definition = filterDefinitions.find((item) => item.id === filterId);
    const option = definition?.options.find((item) => item.label === label);

    if (!option) return;

    ++requestTokenRef.current;
    setFilterValues((previous) => ({
      ...previous,
      [filterId]: option.value,
    }));
  };

  const loadMore = async () => {
    if (
      !selectedEntry ||
      !catalogSupported ||
      categoryReadyKey !== readyKey ||
      !hasMore ||
      isLoading ||
      isLoadingMore ||
      loadingMoreRef.current
    ) {
      return;
    }

    const requestToken = requestTokenRef.current;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);

    const nextPage = page + 1;
    const apiFilters = Object.fromEntries(
      Object.entries(filterValues).filter(([, value]) => value !== ''),
    );

    try {
      const result = await loadMovieCatalogForSource(selectedEntry.source, {
        categoryId: activeCategoryId || undefined,
        filters: apiFilters,
        page: nextPage,
        pageSize: 24,
      });

      if (requestToken !== requestTokenRef.current) return;

      if (result.error) {
        setCatalogError(result.error);
        return;
      }
      setCatalogError('');
      setMovies((previous) => {
        const existingKeys = new Set(
          previous.map((movie) => `${movie.sourceId}:${movie.id}`),
        );
        const newItems = result.items.filter(
          (movie) => !existingKeys.has(`${movie.sourceId}:${movie.id}`),
        );
        return [...previous, ...newItems];
      });

      setPage(result.page);
      setHasMore(result.hasMore && result.items.some(item => !movies.some(movie => movie.id === item.id)));
    } catch (error) {
      if (requestToken === requestTokenRef.current) setCatalogError(error instanceof Error ? error.message : '加载更多影片失败');
    } finally {
      if (requestToken === requestTokenRef.current) {
        loadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    }
  };

  const handleListScroll = (event: {
    nativeEvent: {
      contentOffset: { y: number };
      contentSize: { height: number };
      layoutMeasurement: { height: number };
    };
  }) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    const distanceToBottom =
      contentSize.height - layoutMeasurement.height - contentOffset.y;

    if (distanceToBottom < 400) {
      void loadMore();
    }
  };

  return (
    <View style={[styles.container, { paddingLeft: insets.left, paddingRight: insets.right }]}>
      <View style={[styles.header, { paddingTop: insets.top + 8 }]}>
        <GlassButton
          style={styles.leftHeaderBtn}
          onPress={() => setIsMenuOpen(!isMenuOpen)}
          accessibilityLabel={selectedSource?.name ? `选择影视源，当前为${selectedSource.name}` : '选择影视源'}
          accessibilityState={{ expanded: isMenuOpen }}
        >
          <Ionicons name="albums-outline" size={18} color={ui.text} style={{ marginLeft: 13, marginRight: 7 }} />
          <Text style={styles.leftHeaderText} numberOfLines={1}>
            {selectedSource?.name ?? '选择影视源'}
          </Text>
          <Ionicons name="chevron-down" size={14} color={ui.secondary} style={{ marginHorizontal: 10 }} />
        </GlassButton>
        <GlassButton accessibilityLabel="搜索影片" onPress={() => router.push('/search')}>
          <Ionicons name="search" size={21} color={ui.text} />
        </GlassButton>
      </View>

      {isMenuOpen && (
        <View style={styles.menuOverlay} pointerEvents="box-none">
          <TouchableOpacity style={StyleSheet.absoluteFill} activeOpacity={1}
            accessibilityRole="button" accessibilityLabel="关闭片源列表" onPress={() => setIsMenuOpen(false)} />
          <View style={[styles.dropdownMenu, { top: insets.top + 58 }]}>
            <ScrollView showsVerticalScrollIndicator={false}>
              {sourceGroups.map(group => <View key={group.key}>
                <Text accessibilityRole="header" style={styles.menuGroup}>{group.title}</Text>
                {group.entries.map((entry) => {
                const supported =
                  entry.runtime.adapterRegistered &&
                  entry.capabilities.catalog.status === 'supported';

                const statusText = supported
                  ? '已接入'
                  : entry.capabilities.catalog.status === 'pending'
                    ? '待接入'
                    : '不支持';

                return (
                  <TouchableOpacity
                    key={entry.source.id}
                    style={styles.menuItem}
                    accessibilityRole="button"
                    accessibilityState={{ selected: selectedSourceId === entry.source.id }}
                    onPress={() => handleSourceSelect(entry.source.id)}
                  >
                    <Text style={styles.menuItemText}>
                      {entry.source.name} · {statusText}
                    </Text>
                  </TouchableOpacity>
                );
                })}
              </View>)}
            </ScrollView>
          </View>
        </View>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow:0}} contentContainerStyle={styles.primaryTabs}>
        {categories.map((tab) => (
          <TouchableOpacity
            key={tab.id}
            accessibilityRole="tab"
            accessibilityState={{ selected: activeCategoryId === tab.id }}
            style={styles.primaryTab}
            onPress={() => { if (activeCategoryId !== tab.id) { ++requestTokenRef.current; setCategoryReadyKey(''); setMovies([]); setActiveCategoryId(tab.id); } }}
          >
            <Text
              style={[
                styles.primaryTabText,
                activeCategoryId === tab.id && styles.primaryTabTextActive,
              ]}
            >
              {tab.name}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>

      <View style={styles.filterGroup}>
        {(categoryMenu.sourceKey === sourceKey && categoryReadyKey === readyKey ? filterDefinitions : []).map((definition) => {
          const options = definition.options.map((option) => option.label);
          const selectedValue = filterValues[definition.id] ?? '';
          const selectedLabel =
            definition.options.find((option) => option.value === selectedValue)?.label ??
            options[0] ??
            '';

          return (
            <FilterRow
              key={definition.id}
              label={definition.name}
              options={options}
              selected={selectedLabel}
              onSelect={(value: string) => handleFilterSelect(definition.id, value)}
            />
          );
        })}
      </View>

      <FlatList
        key={`${readyKey}:${columns}`}
        data={categoryMenu.sourceKey === sourceKey && categoryReadyKey === readyKey ? movies : []}
        numColumns={columns}
        keyExtractor={movie => `${movie.sourceId}:${movie.id}`}
        initialNumToRender={9}
        maxToRenderPerBatch={6}
        windowSize={3}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        columnWrapperStyle={styles.movieGrid}
        onScroll={handleListScroll}
        scrollEventThrottle={300}
        renderItem={({ item: movie }) => (
            <TouchableOpacity
              style={[styles.movieCard, { width: cardWidth }]}
              activeOpacity={0.8}
              onPress={() =>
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
                })
              }
            >
              <View style={styles.imageContainer}>
                <MovieArtwork work={movie} account={artworkAccount} fallback={movie.posterUrl} style={styles.posterImage}
                  placeholder={failed => <View style={styles.posterPlaceholder}>
                    <Text style={styles.posterPlaceholderText}>{failed ? '海报加载失败' : '暂无海报'}</Text>
                  </View>} />
                <View style={styles.tagBadge}>
                  <Text style={styles.tagText} numberOfLines={2}>
                    {movie.remarks || movie.year || '影片'}
                  </Text>
                </View>
              </View>
              <Text style={styles.movieTitle} numberOfLines={1}>
                {movie.title}
              </Text>
            </TouchableOpacity>
        )}
        ListFooterComponent={<>
        {isLoading ? (
          <Text style={styles.movieTitle}>正在加载影片…</Text>
        ) : null}

        {!isLoading && catalogError ? (
          <Text style={styles.movieTitle}>{catalogError}</Text>
        ) : null}

        {!isLoading && !catalogError && movies.length === 0 ? (
          <Text style={styles.movieTitle}>当前分类暂无影片</Text>
        ) : null}

        {isLoadingMore ? (
          <Text style={styles.movieTitle}>正在加载更多…</Text>
        ) : null}

        <View style={{ height: 100 }} />
        </>}
      />
    </View>
  );
}

function FilterRow({ label, options, selected, onSelect }: { label: string; options: string[]; selected: string; onSelect: (value: string) => void }) {
  return (
    <View style={styles.filterRow}>
      <Text style={styles.filterLabel}>{label}</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.filterOptions}>
        {options.map((opt: string) => (
          <TouchableOpacity
            key={opt}
            style={[styles.filterChip, selected === opt && styles.filterChipActive]}
            onPress={() => onSelect(opt)}
          >
            <Text style={[styles.filterChipText, selected === opt && styles.filterChipTextActive]}>
              {opt}
            </Text>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  menuGroup: { paddingHorizontal: 16, paddingTop: 10, paddingBottom: 4, color: ui.secondary, fontSize: 13, fontWeight: '600' },
  container: { flex: 1, backgroundColor: ui.page },

  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingHorizontal: 20, paddingBottom: 8, zIndex: 10,
  },
  leftHeaderBtn: {
    flexShrink: 1, maxWidth: '80%', marginRight: 12,
  },
  leftHeaderText: { flexShrink: 1, fontSize: 16, fontWeight: '600', color: ui.text },

  // 下拉菜单 (替代 BlurView)
  menuOverlay: { ...StyleSheet.absoluteFill, zIndex: 9, backgroundColor: 'rgba(0,0,0,0.1)' },
  dropdownMenu: {
    position: 'absolute', left: 20, width: 256, maxWidth: '85%',
    borderRadius: 24, overflow: 'hidden', backgroundColor: ui.surface,
    paddingVertical: 15, maxHeight: 500,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 10, elevation: 5,
  },
  menuItem: { minHeight: 44, justifyContent: 'center', paddingVertical: 12, paddingHorizontal: 20 },
  menuItemText: { fontSize: 16, color: ui.text },

  // 分类与筛选 (固定区域)
  primaryTabs: { flexDirection: 'row', alignItems: 'center', minHeight: 52, marginBottom: 12, gap: 20, paddingHorizontal: 20 },
  primaryTab: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  primaryTabText: { fontSize: 18, color: ui.secondary, fontWeight: '500' },
  primaryTabTextActive: { color: ui.text, fontSize: 23, fontWeight: '700' },

  filterGroup: { marginBottom: 10, paddingHorizontal: 20 },
  filterRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 6 },
  filterLabel: { fontSize: 15, color: ui.secondary, minWidth: 45, paddingRight: 8, fontWeight: '500' },
  filterOptions: { flexDirection: 'row', gap: 8, paddingRight: 20 },
  filterChip: { backgroundColor: ui.fill, paddingHorizontal: 14, paddingVertical: 8, minHeight: 40, justifyContent: 'center', borderRadius: 20 },
  filterChipActive: { backgroundColor: ui.selected },
  filterChipText: { fontSize: 14, color: ui.text },
  filterChipTextActive: { fontWeight: '700' },

  // 滚动区域
  scrollContent: { paddingHorizontal: 20, paddingTop: 10 },
  movieGrid: { gap: 10 },
  movieCard: { marginBottom: 20 },
  imageContainer: { width: '100%', aspectRatio: 2 / 3, borderRadius: 12, overflow: 'hidden', marginBottom: 8, backgroundColor: ui.fill },
  posterImage: { width: '100%', height: '100%' },
  posterPlaceholder: { flex: 1, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6 },
  posterPlaceholderText: { color: ui.secondary, fontSize: 12, textAlign: 'center' },
  tagBadge: { position: 'absolute', bottom: 5, left: 5, right: 5, backgroundColor: '#000C', paddingHorizontal: 6, paddingVertical: 4, borderRadius: 7 },
  tagText: { color: '#fff', fontSize: 11, fontWeight: '600' },
  movieTitle: { fontSize: 14, color: ui.text, textAlign: 'center', fontWeight: '500' },
});
