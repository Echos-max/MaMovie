import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  ScrollView,
  StatusBar,
  useWindowDimensions,
  NativeSyntheticEvent,
  NativeScrollEvent,
  ActivityIndicator,
  Animated,
  Pressable
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons } from '@expo/vector-icons';
import { useRouter, useFocusEffect } from 'expo-router';

import {
  loadMovieCatalogBySource,
  type MovieSourceSection,
} from '@/services/movie-data';
import {
  getContinueWatching,
  type WatchHistoryRecord,
} from '@/services/database';
import { HomeCatalog } from '@/services/home-catalog';
import { listMovieSourceRuntimeInfo, sourceLibraryVersion } from '@/services/source-library';
import type { MovieItem } from '@/types/source-adapter';
import { MovieArtwork } from '@/components/movie-artwork';
import { useTmdbArtworkAccount } from '@/hooks/use-tmdb-account';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { GlassButton } from '@/components/liquid-glass';
import { HomeAmbientBackground } from '@/components/home-ambient-background';

export default function HomeScreen() {
  const router = useRouter();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const bannerHeight = Math.max(320, Math.min(height * 0.66, width * 1.45));
  const artworkAccount = useTmdbArtworkAccount();

  const [selection, setSelection] = useState<{ sourceId: number; index: number }>();
  const [displayedArtwork, setDisplayedArtwork] = useState<Record<string, string>>({});
  const [scrollY] = useState(() => new Animated.Value(0));

  const [catalogSections, setCatalogSections] = useState<MovieSourceSection[]>([]);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryRecord[]>([]);
  const [sourceNames, setSourceNames] = useState<Record<number, string>>({});
  const [loading, setLoading] = useState(true);

  const [cache] = useState(() => new HomeCatalog());
  useFocusEffect(useCallback(() => {
    let active = true;
    async function loadHomeData() {
      try {
        const [history, entries] = await Promise.all([getContinueWatching(30), listMovieSourceRuntimeInfo()]);
        if (!active) return;
        setWatchHistory(history);
        setSourceNames(Object.fromEntries(entries.map(({ source }) => [source.id, source.name])));
        const session = cache.begin(entries, sourceLibraryVersion(entries), false);
        const previous = session.snapshot();
        setCatalogSections(previous);
        if (!session.requested.size) return;
        if (!previous.some(section => section.items.length)) {
          setSelection(undefined);
          setLoading(true);
        }
        await loadMovieCatalogBySource({}, {
          active: () => active,
          library: session.available,
          includeSource: source => session.requested.has(source.id),
          onSection: async section => { if (active) session.record(section); },
          onProgress: () => {
            if (!active) return;
            setCatalogSections(session.snapshot());
            setLoading(false);
          },
        });
        if (active) setCatalogSections(session.snapshot());
      } catch (error) {
        console.error('首页影视源加载失败：', error);
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadHomeData();
    return () => { active = false; };
  }, [cache]));

  // 首页主视觉使用第一个有影片数据的影视源
  const visibleSections = catalogSections.filter(
    (section) => section.items.length > 0,
  );

  const firstSource = visibleSections[0];
  const bannerMovies = firstSource?.items.slice(0, 5) ?? [];
  const selectedIndex = selection && selection.sourceId === firstSource?.source.id ? selection.index : 0;
  const activeIndex = bannerMovies[selectedIndex] ? selectedIndex : 0;
  const currentMovie = bannerMovies[activeIndex];
  const currentArtwork = currentMovie ? displayedArtwork[`${currentMovie.sourceId}:${currentMovie.id}`] : undefined;

  // 其他影视源各自展示独立横向列表
  const otherSources = visibleSections.slice(1);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const contentOffsetX = event.nativeEvent.contentOffset.x;
    const currentIndex = Math.round(contentOffsetX / width);

    if (
      firstSource && currentIndex !== activeIndex
      && currentIndex >= 0
      && currentIndex < bannerMovies.length
    ) {
      setSelection({ sourceId: firstSource.source.id, index: currentIndex });
    }
  };

  const goToDetail = (movie: MovieItem) => {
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

  const continueWatching = (record: WatchHistoryRecord) => {
    router.push({
      pathname: '/detail',
      params: {
        sourceId: String(record.source_id),
        movieId: record.movie_id,
        detailUrl: record.detail_url || '',
        title: record.movie_title,
        posterUrl: record.poster_url || '',
        year: record.year || '',
        episodeId: record.episode_id,
        episodeName: record.episode_name,
        lineId: record.line_id || '',
        resumePosition: String(record.current_time),
      },
    });
  };

  const headerScale = scrollY.interpolate({
    inputRange: [-200, 0],
    outputRange: [1.8, 1],
    extrapolateRight: 'clamp',
  });

  const headerTranslateY = scrollY.interpolate({
    inputRange: [-200, 0],
    outputRange: [-80, 0],
    extrapolateRight: 'clamp',
  });

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <HomeAmbientBackground uri={currentArtwork} />

      <View style={[styles.topBar, { top: insets.top + 8, right: insets.right + 16 }]}>
        <GlassButton overMedia accessibilityLabel="搜索" onPress={() => router.push('/search')}>
          <Ionicons name="search" size={21} color="#fff" />
        </GlassButton>
      </View>

      <Animated.FlatList
        data={otherSources}
        keyExtractor={section => String(section.source.id)}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true },
        )}
        scrollEventThrottle={16}
        ListHeaderComponent={<>
        {/* 顶部海报区 */}
        <Animated.View
          style={[
            styles.headerContainer,
            {
              height: bannerHeight,
              transform: [
                { scale: headerScale },
                { translateY: headerTranslateY },
              ],
            },
          ]}
        >
          {loading ? (
            <View
              style={{
                flex: 1,
                justifyContent: 'center',
                alignItems: 'center',
              }}
            >
              <ActivityIndicator size="large" color="#fff" />
            </View>
          ) : (
            <>
              <ScrollView
                key={firstSource?.source.id}
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onScroll={handleScroll}
                scrollEventThrottle={16}
                style={StyleSheet.absoluteFill}
              >
                {bannerMovies.map(movie => {
                  const key = `${movie.sourceId}:${movie.id}`;
                  return (
                    <Pressable key={key} style={{ width, height: bannerHeight }} onPress={() => goToDetail(movie)}
                      accessibilityRole="button" accessibilityLabel={`查看${movie.title}详情`}>
                      <MovieArtwork work={movie} account={artworkAccount} kind="backdrop" fallback={movie.posterUrl}
                        style={styles.bannerImage} onArtworkDisplay={uri => setDisplayedArtwork(previous =>
                          previous[key] === uri ? previous : { ...previous, [key]: uri })} />
                    </Pressable>
                  );
                })}
              </ScrollView>

              <LinearGradient
                colors={[
                  'rgba(0,0,0,0.5)',
                  'transparent',
                  'rgba(0,0,0,0.85)',
                ]}
                style={StyleSheet.absoluteFill}
                pointerEvents="none"
              />

              <View style={styles.infoOverlay} pointerEvents="none">
                <Text
                  style={styles.title}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {currentMovie?.title || '暂无影片'}
                </Text>

                <Text style={styles.metaText}>
                  影视源 · {firstSource?.source.name || '暂无可用影视源'}
                </Text>

                <Text style={styles.descText} numberOfLines={3}>
                  {currentMovie?.remarks || '暂无影片简介'}
                </Text>

                <Text style={styles.rating}>
                  年份 · {currentMovie?.year || '未知'}
                </Text>

                <View style={styles.pagination}>
                  {bannerMovies.map((movie, index) => (
                    <View
                      key={`${movie.sourceId}:${movie.id}`}
                      style={[
                        styles.dot,
                        activeIndex === index && styles.activeDot,
                      ]}
                    />
                  ))}
                </View>
              </View>
            </>
          )}
        </Animated.View>

        {/* 下方内容区 */}
        <View style={styles.bottomWrapper}>
          <View style={styles.contentContainer}>
            {/* 继续观看：横向列表 */}
            {watchHistory.length > 0 && (
              <>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>继续观看</Text>
                  <Ionicons name="chevron-forward" size={20} color="#fff" />
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.movieListHorizontal}
                  nestedScrollEnabled={true}
                  directionalLockEnabled={true}
                >
                  {watchHistory.map((record) => {
                    const percentage = record.duration > 0
                      ? Math.min(
                          100,
                          Math.floor(
                            (record.current_time / record.duration) * 100,
                          ),
                        )
                      : 0;

                    return (
                      <Pressable
                        key={`${record.source_id}:${record.movie_id}:${record.episode_id}`}
                        style={({ pressed }) => [
                          styles.movieCard,
                          pressed && {
                            opacity: 0.7,
                            transform: [{ scale: 0.96 }],
                          },
                        ]}
                        onPress={() => continueWatching(record)}
                      >
                        <MovieArtwork work={{ title: record.movie_title, year: record.year }} account={artworkAccount} fallback={record.poster_url}
                          style={[
                            styles.moviePoster,
                            { backgroundColor: '#333' },
                          ]}
                        />

                        <Text style={styles.movieTitle} numberOfLines={1}>
                          {record.movie_title}
                        </Text>

                        <Text style={styles.movieYear} numberOfLines={1}>
                          {sourceNames[record.source_id] || '影视源'}
                          {' · '}
                          {record.episode_name}
                          {' · '}
                          {percentage}%
                        </Text>
                      </Pressable>
                    );
                  })}
                </ScrollView>
              </>
            )}

            {/* 第一个影视源：保留原有横向卡片和三列网格 */}
            {firstSource && (
              <>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>正在热映</Text>
                  <Ionicons name="chevron-forward" size={20} color="#fff" />
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.movieListHorizontal}
                  nestedScrollEnabled={true}
                  directionalLockEnabled={true}
                >
                  {firstSource.items.slice(0, 4).map((movie) => (
                    <Pressable
                      key={`${movie.sourceId}:${movie.id}`}
                      style={({ pressed }) => [
                        styles.movieCard,
                        pressed && {
                          opacity: 0.7,
                          transform: [{ scale: 0.96 }],
                        },
                      ]}
                      onPress={() => goToDetail(movie)}
                    >
                      <MovieArtwork work={movie} account={artworkAccount} fallback={movie.posterUrl}
                        style={[
                          styles.moviePoster,
                          { backgroundColor: '#333' },
                        ]}
                      />
                      <Text style={styles.movieTitle} numberOfLines={1}>
                        {movie.title}
                      </Text>
                      <Text style={styles.movieYear}>
                        {movie.year || '未知'}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>

                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>热门推荐</Text>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.movieListHorizontal}
                  nestedScrollEnabled={true}
                  directionalLockEnabled={true}
                >
                  {firstSource.items.slice(0, 20).map((movie) => (
                    <Pressable
                      key={`${movie.sourceId}:${movie.id}`}
                      style={({ pressed }) => [
                        styles.movieCard,
                        pressed && {
                          opacity: 0.7,
                          transform: [{ scale: 0.96 }],
                        },
                      ]}
                      onPress={() => goToDetail(movie)}
                    >
                      <MovieArtwork work={movie} account={artworkAccount} fallback={movie.posterUrl}
                        style={[
                          styles.moviePoster,
                          { backgroundColor: '#333' },
                        ]}
                      />
                      <Text style={styles.movieTitle} numberOfLines={1}>
                        {movie.title}
                      </Text>
                      <Text style={styles.movieYear}>
                        {movie.year || '未知'}
                      </Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </>
            )}

          </View>
        </View>
        </>}
        renderItem={({ item: section }) => (
              <View style={styles.sourceRow}>
                <View style={styles.sectionHeader}>
                  <Text style={styles.sectionTitle}>
                    {section.source.name}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={20}
                    color="#fff"
                  />
                </View>

                <FlatList
                  data={section.items}
                  keyExtractor={movie => `${movie.sourceId}:${movie.id}`}
                  initialNumToRender={4}
                  maxToRenderPerBatch={4}
                  windowSize={3}
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.movieListHorizontal}
                  nestedScrollEnabled={true}
                  directionalLockEnabled={true}
                  renderItem={({ item: movie }) => (
                    <Pressable
                      style={({ pressed }) => [
                        styles.movieCard,
                        pressed && {
                          opacity: 0.7,
                          transform: [{ scale: 0.96 }],
                        },
                      ]}
                      onPress={() => goToDetail(movie)}
                    >
                      <MovieArtwork work={movie} account={artworkAccount} fallback={movie.posterUrl}
                        style={[
                          styles.moviePoster,
                          { backgroundColor: '#333' },
                        ]}
                      />
                      <Text style={styles.movieTitle} numberOfLines={1}>
                        {movie.title}
                      </Text>
                      <Text style={styles.movieYear}>
                        {movie.year || '未知'}
                      </Text>
                    </Pressable>
                  )}
                />
              </View>
        )}
      />
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  topBar: { position: 'absolute', zIndex: 10 },

  headerContainer: {
    width: '100%',
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: 'transparent', // 让底部的动态颜色透过来
  },
  bannerImage: { width: '100%', height: '100%' },

  // === 关键修改：文字靠底部对齐 ===
  infoOverlay: {
    position: 'absolute',
    top: 0, left: 0, right: 0, bottom: 0,
    justifyContent: 'flex-end', // 底部对齐
    alignItems: 'center',
    paddingHorizontal: 30,
    paddingBottom: 40, // 距离屏幕底部的距离，留出空间给圆点
  },
  title: { fontSize: 40, color: '#fff', fontWeight: '700', marginBottom: 12, textShadowColor: '#0008', textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 8 },
  metaText: { color: '#E2E8F0', fontSize: 15, marginBottom: 12, fontWeight: '500' },
  descText: { color: '#CBD5E1', fontSize: 14, lineHeight: 22, textAlign: 'center', marginBottom: 15 },
  rating: { color: '#94A3B8', fontSize: 13, marginBottom: 20, fontWeight: 'bold' },

  // 分页圆点跟着文字一起排布
  pagination: { flexDirection: 'row', justifyContent: 'center', marginTop: 10 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: 'rgba(255,255,255,0.3)', marginHorizontal: 4 },
  activeDot: { backgroundColor: '#fff', width: 6, height: 6, borderRadius: 3 },

  // 下半部分卡片区：改用半透明黑，透出底层的动态背景色
  bottomWrapper: {
    marginTop: -30,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    overflow: 'hidden',
  },
  contentContainer: {
    paddingTop: 20,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    backgroundColor: 'rgba(0, 0, 0, 0.2)', // 叠加一点深色
  },
  sourceRow: { backgroundColor: 'rgba(0, 0, 0, 0.2)' },

  sectionHeader: { flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 15,
    borderTopLeftRadius: 30,
    borderTopRightRadius: 30,
    paddingHorizontal: 20,
    marginTop: 10
  },
  sectionTitle: { color: '#fff', fontSize: 22, fontWeight: 'bold' },

  movieListHorizontal: { paddingLeft: 20, marginBottom: 30 },
  movieCard: { width: 140, marginRight: 15 },
  moviePoster: { width: 140, height: 210, borderRadius: 16, marginBottom: 10 },
  movieTitle: { color: '#fff', fontSize: 15, fontWeight: '500', marginBottom: 4 },
  movieYear: { color: '#94A3B8', fontSize: 13 },

  movieGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 20, justifyContent: 'space-between' },
  gridPoster: { width: '100%', aspectRatio: 2 / 3, borderRadius: 12, marginBottom: 8 },
  gridTitle: { color: '#fff', fontSize: 13, fontWeight: '500', marginBottom: 2 },
  gridYear: { color: '#94A3B8', fontSize: 12 },
});
