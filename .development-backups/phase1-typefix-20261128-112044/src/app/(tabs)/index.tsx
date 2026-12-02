import React, { useState, useRef, useEffect } from 'react';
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
import { useRouter } from 'expo-router';
import { fetchTrendingMovies, getPosterUrl } from "@/services/tmdb";

const { width, height } = Dimensions.get('window');
const HEADER_MAX_HEIGHT = height * 0.65;

// 预设几套好看的背景渐变色，根据海报轮播自动切换
const BG_COLORS = [
  ['#7B8B9E', '#4B5E75', '#1C2838'], // 灰蓝调
  ['#6B7280', '#374151', '#111827'], // 深空灰
  ['#D4A373', '#B97A56', '#5C3A21'], // 沙漠暖橙
  ['#3F4E6B', '#1E2A45', '#0B121E'], // 幽蓝夜空
  ['#8B6B7B', '#5C3E4E', '#2A1923'], // 暗夜紫红
];

export default function HomeScreen() {
  const router = useRouter();
  const [activeIndex, setActiveIndex] = useState(0);
  const scrollRef = useRef<ScrollView>(null);

  const [gridMovies, setGridMovies] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const scrollY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const loadData = async () => {
      try {
        const data = await fetchTrendingMovies('week');
        setGridMovies(data.results || []);
      } catch (error) {
        console.error('TMDB 加载失败:', error);
      } finally {
        setLoading(false);
      }
    };
    loadData();
  }, []);

  const bannerMovies = gridMovies.slice(0, 5);
  const currentMovie = bannerMovies[activeIndex];

  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const contentOffsetX = event.nativeEvent.contentOffset.x;
    const currentIndex = Math.round(contentOffsetX / width);
    if (currentIndex !== activeIndex && currentIndex >= 0 && currentIndex < bannerMovies.length) {
      setActiveIndex(currentIndex);
    }
  };

  const goToDetail = (id: number, title: string) => {
    router.push(`/detail?id=${id}`);
  };

  // 下拉放大动画插值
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

  // 获取当前背景色
  const currentBgColors = BG_COLORS[activeIndex % BG_COLORS.length];

  return (
      <View style={styles.container}>
        <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

        {/* 1. 全屏动态背景：随 activeIndex 改变颜色 */}
        <LinearGradient
            colors={currentBgColors as [string, string, string]}
            style={StyleSheet.absoluteFill}
        />

        <View style={styles.topBar}>
          <Pressable
              style={({ pressed }) => [styles.searchBtn, pressed && { opacity: 0.7 }]}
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
                { useNativeDriver: true }
            )}
            scrollEventThrottle={16}
        >
          {/* 顶部海报区 */}
          <Animated.View style={[
            styles.headerContainer,
            { transform: [{ scale: headerScale }, { translateY: headerTranslateY }] }
          ]}>
            {loading ? (
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                  <ActivityIndicator size="large" color="#fff" />
                </View>
            ) : (
                <>
                  {/* 横向海报滚动 */}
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
                        <View key={movie.id} style={styles.bannerItem}>
                          <Image
                              source={{ uri: getPosterUrl(movie.backdrop_path || movie.poster_path, 'original') }}
                              style={styles.bannerImage}
                              resizeMode="cover"
                          />
                        </View>
                    ))}
                  </ScrollView>

                  {/* 渐变遮罩：加深底部，让文字清晰 */}
                  <LinearGradient
                      colors={['rgba(0,0,0,0.5)', 'transparent', 'rgba(0,0,0,0.85)']}
                      style={StyleSheet.absoluteFill}
                      pointerEvents="none"
                  />

                  {/* 2. 文字信息层：靠底部排版，不拦截触摸 */}
                  <View style={styles.infoOverlay} pointerEvents="none">
                    <Text style={styles.title} numberOfLines={1} adjustsFontSizeToFit>
                      {currentMovie?.title || '加载中...'}
                    </Text>
                    <Text style={styles.metaText}>
                      剧情 · {currentMovie?.release_date ? currentMovie.release_date.split('-')[0] : '未知'}
                    </Text>
                    <Text style={styles.descText} numberOfLines={3}>
                      {currentMovie?.overview || '暂无简介...'}
                    </Text>
                    <Text style={styles.rating}>
                      TMDB <Text style={{ color: '#4ADE80' }}>{currentMovie?.vote_average?.toFixed(1)}</Text>
                    </Text>

                    {/* 分页圆点 */}
                    <View style={styles.pagination}>
                      {bannerMovies.map((_, i) => (
                          <View key={i} style={[styles.dot, activeIndex === i && styles.activeDot]} />
                      ))}
                    </View>
                  </View>
                </>
            )}
          </Animated.View>

          {/* ====== 下方内容区 ====== */}
          <View style={styles.bottomWrapper}>
            <View style={styles.contentContainer}>

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>正在热映</Text>
                <Ionicons name="chevron-forward" size={20} color="#fff" />
              </View>

              {loading ? (
                  <ActivityIndicator size="small" color="#fff" style={{ marginVertical: 20, alignSelf: 'flex-start', marginLeft: 20 }} />
              ) : (
                  <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      style={styles.movieListHorizontal}
                      nestedScrollEnabled={true}
                      directionalLockEnabled={true}
                  >
                    {gridMovies.slice(0, 4).map((m) => (
                        <Pressable
                            key={m.id}
                            style={({ pressed }) => [
                              styles.movieCard,
                              pressed && { opacity: 0.7, transform: [{ scale: 0.96 }] }
                            ]}
                            onPress={() => goToDetail(m.id, m.title)}
                        >
                          <Image
                              source={{ uri: getPosterUrl(m.poster_path) }}
                              style={[styles.moviePoster, { backgroundColor: '#333' }]}
                          />
                          <Text style={styles.movieTitle} numberOfLines={1}>{m.title}</Text>
                          <Text style={styles.movieYear}>
                            {m.release_date ? m.release_date.split('-')[0] : '未知'}
                          </Text>
                        </Pressable>
                    ))}
                  </ScrollView>
              )}

              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>热门推荐</Text>
              </View>

              {loading ? (
                  <ActivityIndicator size="large" color="#fff" style={{ marginTop: 20 }} />
              ) : (
                  <View style={styles.movieGrid}>
                    {gridMovies.map((m) => (
                        <Pressable
                            key={m.id}
                            style={({ pressed }) => [
                              styles.gridCard,
                              pressed && { opacity: 0.7, transform: [{ scale: 0.96 }] }
                            ]}
                            onPress={() => goToDetail(m.id, m.title)}
                        >
                          <Image
                              source={{ uri: getPosterUrl(m.poster_path) }}
                              style={[styles.gridPoster, { backgroundColor: '#333' }]}
                          />
                          <Text style={styles.gridTitle} numberOfLines={1}>{m.title}</Text>
                          <Text style={styles.gridYear}>
                            {m.release_date ? m.release_date.split('-')[0] : '未知'}
                          </Text>
                        </Pressable>
                    ))}
                  </View>
              )}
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