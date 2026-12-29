import React, { useEffect, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  StatusBar,
  Dimensions,
  Platform
} from 'react-native';
import { sourceLibraryVersion } from '../../services/source-library';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';
import type { MovieCategory, MovieCategoryId } from '../../types/source-adapter';
import {
  listCategorySources,
  loadMovieCategoriesForSource,
  loadMovieFiltersForSource,
  loadMovieCatalogForSource,
} from '../../services/movie-data';

const { width } = Dimensions.get('window');
const ITEM_WIDTH = (width - 40 - 20) / 3;

export default function DiscoverScreen() {
  const router = useRouter();

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [sourceEntries, setSourceEntries] = useState<Awaited<ReturnType<typeof listCategorySources>>>([]);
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
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <View style={styles.header}>
        <TouchableOpacity
          style={styles.leftHeaderBtn}
          onPress={() => setIsMenuOpen(!isMenuOpen)}
          activeOpacity={0.7}
        >
          <Ionicons name="copy-outline" size={18} color="#000" style={{ marginRight: 6 }} />
          <Text style={styles.leftHeaderText}>
            {selectedSource?.name ?? '选择影视源'}
          </Text>
        </TouchableOpacity>

        <View style={styles.rightHeaderBtns}>
          <TouchableOpacity style={styles.iconBtn}>
            <Ionicons name="paper-plane-outline" size={22} color="#000" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.iconBtn} onPress={() => router.push('/search')}>
            <Ionicons name="search" size={24} color="#000" />
          </TouchableOpacity>
        </View>
      </View>

      {isMenuOpen && (
        <TouchableOpacity
          style={styles.menuOverlay}
          activeOpacity={1}
          onPress={() => setIsMenuOpen(false)}
        >
          <View style={styles.dropdownMenu}>
            <ScrollView showsVerticalScrollIndicator={false}>
              {sourceEntries.map((entry) => {
                const supported =
                  entry.runtime.adapterRegistered &&
                  entry.capabilities.catalog.status === 'supported';

                const statusText = supported
                  ? '可用'
                  : entry.capabilities.catalog.status === 'pending'
                    ? '待接入'
                    : '不支持';

                return (
                  <TouchableOpacity
                    key={entry.source.id}
                    style={styles.menuItem}
                    onPress={() => handleSourceSelect(entry.source.id)}
                  >
                    <Text style={styles.menuItemText}>
                      {entry.source.name} · {statusText}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>
        </TouchableOpacity>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{flexGrow:0}} contentContainerStyle={styles.primaryTabs}>
        {categories.map((tab) => (
          <TouchableOpacity
            key={tab.id}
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

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
        onScroll={handleListScroll}
        scrollEventThrottle={300}
      >
        <View style={styles.movieGrid}>
          {(categoryMenu.sourceKey === sourceKey && categoryReadyKey === readyKey ? movies : []).map((movie) => (
            <TouchableOpacity
              key={`${movie.sourceId}:${movie.id}`}
              style={styles.movieCard}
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
                    remarks: movie.remarks || '',
                    detailUrl: movie.detailUrl || '',
                  },
                })
              }
            >
              <View style={styles.imageContainer}>
                {movie.posterUrl ? (
                  <Image
                    source={{ uri: movie.posterUrl }}
                    style={styles.posterImage}
                  />
                ) : null}
                <View style={styles.tagBadge}>
                  <Text style={styles.tagText}>
                    {movie.remarks || movie.year || '影片'}
                  </Text>
                </View>
              </View>
              <Text style={styles.movieTitle} numberOfLines={1}>
                {movie.title}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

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
      </ScrollView>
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
  container: { flex: 1, backgroundColor: '#F8F9FA' },

  header: {
    flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center',
    paddingTop: Platform.OS === 'ios' ? 60 : 40, paddingHorizontal: 20, paddingBottom: 10,
    zIndex: 10, backgroundColor: '#F8F9FA' // 避免滚动时透视
  },
  leftHeaderBtn: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff',
    paddingHorizontal: 15, paddingVertical: 8, borderRadius: 20,
    borderWidth: 1, borderColor: '#E5E5E5',
  },
  leftHeaderText: { fontSize: 16, fontWeight: '600' },
  rightHeaderBtns: {
    flexDirection: 'row', alignItems: 'center', borderRadius: 20,
    paddingHorizontal: 10, paddingVertical: 8,
    backgroundColor: 'rgba(255,255,255,0.8)', // 替代 BlurView
    borderWidth: 1, borderColor: '#E5E5E5',
  },
  iconBtn: { marginHorizontal: 8 },

  // 下拉菜单 (替代 BlurView)
  menuOverlay: { ...StyleSheet.absoluteFill, zIndex: 9, backgroundColor: 'rgba(0,0,0,0.1)' },
  dropdownMenu: {
    position: 'absolute', top: Platform.OS === 'ios' ? 110 : 90, left: 20, width: 240,
    borderRadius: 24, overflow: 'hidden', backgroundColor: '#FFFFFF',
    paddingVertical: 15, maxHeight: 500,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 10, elevation: 5,
  },
  menuItem: { paddingVertical: 12, paddingHorizontal: 20 },
  menuItemText: { fontSize: 16, color: '#333' },

  // 分类与筛选 (固定区域)
  primaryTabs: { flexDirection: 'row',height:35, marginTop: 15, marginBottom: 50, gap: 20, paddingHorizontal: 20, },
  primaryTabText: { fontSize: 18, color: '#888', fontWeight: '500' },
  primaryTabTextActive: { color: '#000', fontSize: 22, fontWeight: 'bold' },

  filterGroup: { marginBottom: 10, paddingHorizontal: 20 },
  filterRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 12 },
  filterLabel: { fontSize: 15, color: '#333', width: 45, fontWeight: '500' },
  filterOptions: { flexDirection: 'row', gap: 10, paddingRight: 20 },
  filterChip: { backgroundColor: '#EFEFEF', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 8 },
  filterChipActive: { backgroundColor: '#333' },
  filterChipText: { fontSize: 14, color: '#333' },
  filterChipTextActive: { color: '#fff' },

  // 滚动区域
  scrollContent: { paddingHorizontal: 20, paddingTop: 10 },
  movieGrid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-start', gap: 10 },
  movieCard: { width: ITEM_WIDTH, marginBottom: 20 },
  imageContainer: { width: '100%', aspectRatio: 2 / 3, borderRadius: 6, overflow: 'hidden', marginBottom: 8, backgroundColor: '#E0E0E0' },
  posterImage: { width: '100%', height: '100%' },
  tagBadge: { position: 'absolute', top: 0, right: 0, backgroundColor: '#F09B59', paddingHorizontal: 8, paddingVertical: 4, borderBottomLeftRadius: 8 },
  tagText: { color: '#fff', fontSize: 11, fontWeight: 'bold' },
  movieTitle: { fontSize: 14, color: '#333', textAlign: 'center', fontWeight: '500' },

  // 悬浮底栏
  floatingTabBarContainer: { position: 'absolute', bottom: 30, width: '100%', alignItems: 'center', zIndex: 100 },
  floatingTabBar: {
    flexDirection: 'row', width: '85%', height: 64, borderRadius: 32, overflow: 'hidden',
    borderWidth: 1, borderColor: 'rgba(255,255,255,0.5)', backgroundColor: 'rgba(255,255,255,0.95)',
    alignItems: 'center', padding: 6,
    shadowColor: '#000', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.1, shadowRadius: 10, elevation: 5,
  },
  tabItem: { flex: 1, justifyContent: 'center', alignItems: 'center', height: '100%', borderRadius: 26 },
  tabItemActive: { backgroundColor: '#4A90E2', flexDirection: 'row', gap: 6 },
  tabItemText: { fontSize: 12, color: '#333', marginTop: 2 },
  tabItemTextActive: { fontSize: 15, color: '#fff', fontWeight: 'bold' },
});
