import React, { useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Image,
  ScrollView,
  StatusBar,
  Dimensions,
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

const { width, height } = Dimensions.get('window');
const HEADER_MAX_HEIGHT = height * 0.65;

const BG_COLORS = [
  ['#7B8B9E', '#4B5E75', '#1C2838'],
  ['#6B7280', '#374151', '#111827'],
  ['#D4A373', '#B97A56', '#5C3A21'],
  ['#3F4E6B', '#1E2A45', '#0B121E'],
  ['#8B6B7B', '#5C3E4E', '#2A1923'],
];


export default function HomeScreen() {
  const router = useRouter();

  const [activeIndex, setActiveIndex] = useState(0);
  const scrollRef = useRef<React.ElementRef<typeof ScrollView>>(null);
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
          setActiveIndex(0);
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
  const currentMovie = bannerMovies[activeIndex] ?? bannerMovies[0];

  // 其他影视源各自展示独立横向列表
  const otherSources = visibleSections.slice(1);

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const contentOffsetX = event.nativeEvent.contentOffset.x;
    const currentIndex = Math.round(contentOffsetX / width);

    if (
      currentIndex !== activeIndex
      && currentIndex >= 0
      && currentIndex < bannerMovies.length
    ) {
      setActiveIndex(currentIndex);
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

  const currentBgColors = BG_COLORS[activeIndex % BG_COLORS.length];

  return (
    <View style={styles.container}>
      <StatusBar barStyle="light-content" />

      <LinearGradient
        colors={currentBgColors as [string, string, string]}
        style={StyleSheet.absoluteFill}
      />

      <View style={styles.topBar}>
        <Pressable
          style={({ pressed }) => [
            styles.searchBtn,
            pressed && { opacity: 0.7 },
          ]}
          onPress={() => router.push('/search')}
        >
          <Ionicons name="search" size={24} color="#fff" />
        </Pressable>
      </View>

      <Animated.ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{ paddingBottom: 120 }}
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: scrollY } } }],
          { useNativeDriver: true },
        )}
        scrollEventThrottle={16}
      >
        {/* 顶部海报区 */}
        <Animated.View
          style={[
            styles.headerContainer,
            {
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
                horizontal
                pagingEnabled
                showsHorizontalScrollIndicator={false}
                onScroll={handleScroll}
                scrollEventThrottle={16}
                ref={scrollRef}
                style={StyleSheet.absoluteFill}
              >
                {bannerMovies.map((movie) => (
                  <View
                    key={`${movie.sourceId}:${movie.id}`}
                    style={styles.bannerItem}
                  >
                    <Image
                      source={
                        movie.posterUrl
                          ? { uri: movie.posterUrl }
                          : undefined
                      }
                      style={styles.bannerImage}
                      resizeMode="cover"
                    />
                  </View>
                ))}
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
                        <Image
                          source={
                            record.poster_url
                              ? { uri: record.poster_url }
                              : undefined
                          }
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
                      <Image
                        source={
                          movie.posterUrl
                            ? { uri: movie.posterUrl }
                            : undefined
                        }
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
                      <Image
                        source={
                          movie.posterUrl
                            ? { uri: movie.posterUrl }
                            : undefined
                        }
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

            {/* 其他影视源：每个源独立横向列表 */}
            {otherSources.map((section) => (
              <View key={section.source.id}>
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

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.movieListHorizontal}
                  nestedScrollEnabled={true}
                  directionalLockEnabled={true}
                >
                  {section.items.map((movie) => (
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
                      <Image
                        source={
                          movie.posterUrl
                            ? { uri: movie.posterUrl }
                            : undefined
                        }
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
              </View>
            ))}
          </View>
        </View>
      </Animated.ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#000' },
  topBar: { position: 'absolute', top: 60, right: 20, zIndex: 10 },
  searchBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: 'rgba(255,255,255,0.2)' },

  headerContainer: {
    height: HEADER_MAX_HEIGHT,
    width: width,
    position: 'relative',
    overflow: 'hidden',
    backgroundColor: 'transparent', // 让底部的动态颜色透过来
  },
  bannerItem: { width: width, height: HEADER_MAX_HEIGHT },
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
  title: { fontSize: 56, color: '#fff', fontWeight: '300', fontStyle: 'italic', marginBottom: 15, letterSpacing: 4, textShadowColor: 'rgba(0, 0, 0, 0.5)', textShadowOffset: { width: 1, height: 1 }, textShadowRadius: 10 },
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
  moviePoster: { width: 140, height: 210, borderRadius: 16, marginBottom: 10, resizeMode: 'cover' },
  movieTitle: { color: '#fff', fontSize: 15, fontWeight: '500', marginBottom: 4 },
  movieYear: { color: '#94A3B8', fontSize: 13 },

  movieGrid: { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 20, justifyContent: 'space-between' },
  gridCard: { width: (width - 55) / 3, marginBottom: 20 },
  gridPoster: { width: '100%', aspectRatio: 2 / 3, borderRadius: 12, marginBottom: 8 },
  gridTitle: { color: '#fff', fontSize: 13, fontWeight: '500', marginBottom: 2 },
  gridYear: { color: '#94A3B8', fontSize: 12 },
});
