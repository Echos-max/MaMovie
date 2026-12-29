import React, { useContext, useEffect, useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Image,
    ScrollView,
    TouchableOpacity,
    StatusBar,
    Dimensions,
    Animated,
    Platform,
    ActivityIndicator,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { TabBarVisibilityContext } from '@/components/app-tabs';
import { fetchMovieDetails, getPosterUrl } from '@/services/tmdb';

const { width, height } = Dimensions.get('window');
const HEADER_HEIGHT = height * 0.55;
const LINES = ['线路一 (默认)', '线路二 (备用)', '线路三 (高清)'];

// 兜底数据
const FALLBACK_MOVIE = {
    id: 999999,
    title: '风生水起',
    overview: '本剧讲述了上世纪90年代，一群怀揣梦想的大学毕业生南下广州寻梦的故事。徐峥扮演的男主角来到当时广告业很发达的广州，...',
    release_date: '1999-01-01',
    production_countries: [{ name: '中国大陆' }],
    status: 'Released',
    vote_average: 8.5,
    backdrop_path: 'https://picsum.photos/seed/fengsheng/800/1200',
    credits: {
        crew: [{ id: 1, name: '蔺水净', job: 'Director', profile_path: 'https://picsum.photos/seed/director/200' }],
        cast: [
            { id: 2, name: '韩东君', character: '演员 Actor', profile_path: 'https://picsum.photos/seed/actor1/200' },
            { id: 3, name: '傅菁', character: '演员 Actress', profile_path: 'https://picsum.photos/seed/actor2/200' },
            { id: 4, name: '王伊瑶', character: '演员', profile_path: 'https://picsum.photos/seed/actor3/200' },
            { id: 5, name: '尹铸', character: '演员', profile_path: 'https://picsum.photos/seed/actor4/200' },
        ]
    }
};

export default function DetailScreen() {
    const router = useRouter();
    const { id } = useLocalSearchParams();

    const { setIsHidden } = useContext(TabBarVisibilityContext);
    useEffect(() => {
        setIsHidden(true);
        return () => setIsHidden(false);
    }, [setIsHidden]);

    const [movie, setMovie] = useState<any>(null);
    const [loading, setLoading] = useState(true);

    const [activeEpisode, setActiveEpisode] = useState(1);
    const [activeLine, setActiveLine] = useState(0);

    const scrollY = useRef(new Animated.Value(0)).current;

    useEffect(() => {
        let isMounted = true;
        const loadDetail = async () => {
            if (!id) {
                if (isMounted) {
                    setMovie(FALLBACK_MOVIE);
                    setLoading(false);
                }
                return;
            }
            try {
                setLoading(true);
                const fetchPromise = fetchMovieDetails(id as string);
                const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('请求超时')), 5000));
                const data: any = await Promise.race([fetchPromise, timeoutPromise]);
                if (isMounted) setMovie(data);
            } catch (error) {
                console.error('获取详情失败，使用兜底数据:', error);
                if (isMounted) setMovie(FALLBACK_MOVIE);
            } finally {
                if (isMounted) setLoading(false);
            }
        };
        loadDetail();
        return () => { isMounted = false; };
    }, [id]);

    // ==========================================
    // === 修改：取消放大，只保留上滑视差 ===
    // ==========================================

    // 向下拉时（scrollY < 0），位移设为0，图片固定不动；上滑时（scrollY > 0）产生视差
    const imageTranslateY = scrollY.interpolate({
        inputRange: [0, HEADER_HEIGHT],
        outputRange: [0, HEADER_HEIGHT * 0.4],
        extrapolate: 'clamp',
    });

    // 上滑时的黑色遮罩
    const overlayOpacity = scrollY.interpolate({
        inputRange: [0, 200],
        outputRange: [0, 0.85],
        extrapolate: 'clamp',
    });

    if (loading) {
        return (
            <View style={[styles.container, { justifyContent: 'center', alignItems: 'center' }]}>
                <ActivityIndicator size="large" color="#fff" />
                <Text style={{ color: '#fff', marginTop: 10 }}>加载中...</Text>
            </View>
        );
    }

    const displayMovie = movie || FALLBACK_MOVIE;
    const releaseYear = displayMovie.release_date ? displayMovie.release_date.split('-')[0] : '未知年份';
    const country = displayMovie.production_countries?.[0]?.name || '未知地区';
    const statusText = displayMovie.status === 'Released' ? '已完结' : '连载中';
    const rating = displayMovie.vote_average ? displayMovie.vote_average.toFixed(1) : '暂无';

    const crew = displayMovie.credits?.crew || [];
    const cast = displayMovie.credits?.cast || [];
    const director = crew.find((c: any) => c.job === 'Director');
    const displayCast = [
        ...(director ? [{ id: director.id, name: director.name, role: '导演', profile_path: director.profile_path }] : []),
        ...cast.slice(0, 5).map((c: any) => ({ id: c.id, name: c.name, role: c.character || '演员', profile_path: c.profile_path }))
    ];

    const episodes = [1, 2, 3, 4, 5, 6].map(num => ({
        id: num,
        title: `第 ${num} 集`,
        img: getPosterUrl(displayMovie.backdrop_path || displayMovie.poster_path, 'w780') || displayMovie.backdrop_path
    }));

    const bgImageUri = getPosterUrl(displayMovie.backdrop_path || displayMovie.poster_path, 'w780') || displayMovie.backdrop_path;

    return (
        <View style={styles.container}>
            <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

            {/* 永远铺满全屏的兜底底色，无论怎么操作都不会露黑 */}
            <Image source={{ uri: bgImageUri }} style={styles.fullScreenBg} blurRadius={80} />
            <View style={styles.backgroundOverlay} />

            <View style={styles.topNav}>
                <TouchableOpacity style={styles.navIconBtn} onPress={() => router.back()}>
                    <Ionicons name="chevron-back" size={24} color="#fff" />
                </TouchableOpacity>
                <View style={{ flex: 1 }} />
            </View>

            <Animated.ScrollView
                showsVerticalScrollIndicator={false}
                scrollEventThrottle={16}
                // === 核心：禁用 iOS/Android 的下拉回弹，彻底杜绝下拉露底 ===
                bounces={false}
                overScrollMode="never"
                onScroll={Animated.event(
                    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
                    { useNativeDriver: true }
                )}
            >
                {/* 头部区域 */}
                <View style={styles.headerSection}>
                    {/* 取消缩放，只保留位移视差 */}
                    <Animated.Image
                        source={{ uri: bgImageUri }}
                        style={[
                            styles.bgImage,
                            { transform: [{ translateY: imageTranslateY }] }
                        ]}
                        resizeMode="cover"
                    />

                    <View style={styles.gradientOverlay} />
                    <Animated.View style={[styles.darkMask, { opacity: overlayOpacity }]} pointerEvents="none" />

                    <View style={styles.headerInfo}>
                        <Text style={styles.mainTitle} numberOfLines={1} adjustsFontSizeToFit>{displayMovie.title}</Text>

                        <View style={styles.tagsRow}>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{releaseYear}</Text></View>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{country}</Text></View>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{statusText}</Text></View>
                        </View>

                        <View style={styles.sourceTag}>
                            <Text style={styles.sourceTagText}>💥 TMDB | 评分: {rating} 💥</Text>
                        </View>

                        <Text style={styles.description} numberOfLines={3}>
                            {displayMovie.overview || '暂无简介...'}
                        </Text>
                    </View>
                </View>

                {/* 下方内容区 */}
                <View style={styles.contentBody}>
                    <TouchableOpacity style={styles.playBtn} activeOpacity={0.8}>
                        <Ionicons name="play" size={20} color="#000" />
                        <Text style={styles.playBtnText}>播放 · 第01集</Text>
                    </TouchableOpacity>

                    {/* 演职员 */}
                    <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>演职员</Text>
                        <Text style={styles.sectionCount}>{displayCast.length}</Text>
                    </View>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.castScroll} contentContainerStyle={{ paddingHorizontal: 20 }}>
                        {displayCast.map((castItem: any) => (
                            <View key={castItem.id} style={styles.castItem}>
                                <Image source={{ uri: getPosterUrl(castItem.profile_path, 'w185') || 'https://via.placeholder.com/150' }} style={styles.castAvatar} />
                                <Text style={styles.castName} numberOfLines={1}>{castItem.name}</Text>
                                <Text style={styles.castRole} numberOfLines={1}>{castItem.role}</Text>
                            </View>
                        ))}
                    </ScrollView>

                    {/* 线路选择 */}
                    <Text style={[styles.sectionTitle, { paddingHorizontal: 20, marginBottom: 10 }]}>选择线路</Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 20 }} contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}>
                        {LINES.map((line, index) => (
                            <TouchableOpacity
                                key={index}
                                style={[styles.lineBtn, activeLine === index && styles.lineBtnActive]}
                                onPress={() => setActiveLine(index)}
                            >
                                <Text style={[styles.lineBtnText, activeLine === index && styles.lineBtnTextActive]}>{line}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

                    {/* 选集控制栏 */}
                    <View style={styles.episodeControls}>
                        <TouchableOpacity style={styles.seasonSelector}>
                            <Text style={styles.seasonText}>第 1 季</Text>
                            <Ionicons name="chevron-down" size={16} color="#fff" style={{ marginLeft: 4 }} />
                        </TouchableOpacity>

                        <View style={styles.controlBtns}>
                            <TouchableOpacity style={styles.controlBtn}>
                                <Ionicons name="sparkles" size={14} color="#fff" />
                                <Text style={styles.controlBtnText}>刮削</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.controlBtn}>
                                <Ionicons name="arrow-up" size={14} color="#fff" />
                                <Text style={styles.controlBtnText}>正序</Text>
                            </TouchableOpacity>
                            <TouchableOpacity style={styles.controlBtn}>
                                <Ionicons name="grid" size={14} color="#fff" />
                                <Text style={styles.controlBtnText}>全部剧集 (6)</Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    {/* 数字选集圆点 */}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.epNumScroll} contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}>
                        {episodes.map((ep) => (
                            <TouchableOpacity
                                key={ep.id}
                                style={[styles.epNumBtn, activeEpisode === ep.id && styles.epNumBtnActive]}
                                onPress={() => setActiveEpisode(ep.id)}
                            >
                                <Text style={[styles.epNumText, activeEpisode === ep.id && styles.epNumTextActive]}>{ep.id}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

                    {/* 剧集预览卡片列表 */}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.previewScroll} contentContainerStyle={{ paddingHorizontal: 20, gap: 15 }}>
                        {episodes.map((ep) => {
                            const isActive = activeEpisode === ep.id;
                            return (
                                <TouchableOpacity key={ep.id} style={styles.previewCard} activeOpacity={0.8} onPress={() => setActiveEpisode(ep.id)}>
                                    <View style={[styles.previewImgContainer, isActive && styles.previewImgContainerActive]}>
                                        <Image source={{ uri: ep.img }} style={styles.previewImg} />
                                        <View style={styles.previewGradient} />
                                        <View style={styles.epBadge}>
                                            <Ionicons name="play" size={10} color="#fff" />
                                            <Text style={styles.epBadgeText}>E{ep.id.toString().padStart(2, '0')}</Text>
                                        </View>
                                        <Text style={styles.watermark}>优享(日间用)</Text>
                                    </View>
                                    <Text style={styles.previewDesc}>{releaseYear} · 第{ep.id}集</Text>
                                    <Text style={styles.previewTitle}>第 {ep.id} 集</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>

                    <View style={{ height: 80 }} />
                </View>
            </Animated.ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, width: '100%', backgroundColor: '#000' },

    // 全屏静态底色（永远在后面）
    fullScreenBg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', opacity: 0.9 },
    backgroundOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)' },

    topNav: { position: 'absolute', top: Platform.OS === 'ios' ? 60 : 40, left: 20, right: 20, flexDirection: 'row', alignItems: 'center', zIndex: 100 },
    navIconBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center' },

    headerSection: {
        height: HEADER_HEIGHT,
        position: 'relative',
        justifyContent: 'flex-end',
        // 保留 overflow hidden，因为取消了放大，上滑视差时不需要图片溢出
        overflow: 'hidden',
    },

    // 图片尺寸合理，不放大
    bgImage: {
        position: 'absolute',
        top: 0,
        left: 0,
        width: width,
        height: HEADER_HEIGHT,
    },

    gradientOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.1)' },
    darkMask: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: '#000' },

    headerInfo: { paddingHorizontal: 20, paddingBottom: 25, alignItems: 'center' },
    mainTitle: { fontSize: 34, color: '#fff', fontWeight: 'bold', marginBottom: 12, textShadowColor: 'rgba(0,0,0,0.5)', textShadowOffset: { width: 1, height: 1 }, textShadowRadius: 5 },
    tagsRow: { flexDirection: 'row', gap: 10, marginBottom: 10 },
    tagPill: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, backgroundColor: 'rgba(0,0,0,0.3)' },
    tagText: { color: '#E2E8F0', fontSize: 13 },
    sourceTag: { borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)', paddingHorizontal: 12, paddingVertical: 4, borderRadius: 12, marginBottom: 15 },
    sourceTagText: { color: '#E2E8F0', fontSize: 13 },
    description: { color: '#CBD5E1', fontSize: 13, lineHeight: 20, textAlign: 'left', width: '100%' },
    contentBody: { backgroundColor: 'transparent', paddingTop: 20 },
    playBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', backgroundColor: '#fff', marginHorizontal: 20, height: 50, borderRadius: 25, marginBottom: 30 },
    playBtnText: { color: '#000', fontSize: 16, fontWeight: 'bold', marginLeft: 8 },
    sectionHeader: { flexDirection: 'row', alignItems: 'baseline', paddingHorizontal: 20, marginBottom: 15 },
    sectionTitle: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
    sectionCount: { color: '#888', fontSize: 14, marginLeft: 8 },
    castScroll: { marginBottom: 25 },
    castItem: { width: 70, marginRight: 15, alignItems: 'center' },
    castAvatar: { width: 64, height: 64, borderRadius: 32, marginBottom: 8, backgroundColor: '#333' },
    castName: { color: '#fff', fontSize: 13, fontWeight: '500', marginBottom: 2 },
    castRole: { color: '#888', fontSize: 11 },
    lineBtn: { paddingHorizontal: 16, paddingVertical: 8, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.1)' },
    lineBtnActive: { backgroundColor: '#fff' },
    lineBtnText: { color: '#ccc', fontSize: 14 },
    lineBtnTextActive: { color: '#000', fontWeight: 'bold' },
    episodeControls: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 15 },
    seasonSelector: { flexDirection: 'row', alignItems: 'center' },
    seasonText: { color: '#fff', fontSize: 18, fontWeight: 'bold' },
    controlBtns: { flexDirection: 'row', gap: 8 },
    controlBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(255,255,255,0.15)', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, gap: 4 },
    controlBtnText: { color: '#fff', fontSize: 12 },
    epNumScroll: { marginBottom: 20 },
    epNumBtn: { width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.15)', justifyContent: 'center', alignItems: 'center' },
    epNumBtnActive: { backgroundColor: '#fff' },
    epNumText: { color: '#fff', fontSize: 16 },
    epNumTextActive: { color: '#000', fontWeight: 'bold' },
    previewScroll: { marginBottom: 20 },
    previewCard: { width: 240 },
    previewImgContainer: { width: '100%', height: 135, borderRadius: 12, overflow: 'hidden', marginBottom: 8, position: 'relative', borderWidth: 2, borderColor: 'transparent' },
    previewImgContainerActive: { borderColor: '#fff' },
    previewImg: { width: '100%', height: '100%' },
    previewGradient: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.15)' },
    epBadge: { position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.6)', paddingHorizontal: 8, paddingVertical: 4, borderRadius: 6 },
    epBadgeText: { color: '#fff', fontSize: 11, marginLeft: 4, fontWeight: 'bold' },
    watermark: { position: 'absolute', bottom: 8, right: 8, color: 'rgba(255,255,255,0.7)', fontSize: 11 },
    previewDesc: { color: '#888', fontSize: 13, marginBottom: 4 },
    previewTitle: { color: '#fff', fontSize: 16, fontWeight: '500' },
});