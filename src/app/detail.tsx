import React, { useContext, useEffect, useState } from 'react';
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
    Alert,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { TabBarVisibilityContext } from '@/components/app-tabs';
import { fetchMovieDetails, getPosterUrl } from '@/services/tmdb';
import type { MovieDetail, MovieEpisode, MovieItem } from '@/types/source-adapter';
import type { MovieSourceRecord } from '@/types/subscription';
import { listMovieSourceRuntimeInfo } from '@/services/source-library';
import {
    getSourceMovieDetail,
    getSourcePlayback,
} from '@/services/source-adapter-runtime';

const { width, height } = Dimensions.get('window');
const HEADER_HEIGHT = height * 0.55;
const LINES = ['线路一 (默认)', '线路二 (备用)', '线路三 (高清)'];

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

function getRouteValue(value: string | string[] | undefined): string | undefined {
    if (typeof value === 'string') return value.trim() || undefined;
    if (Array.isArray(value)) return value[0]?.trim() || undefined;
    return undefined;
}

type SourceLine = {
    key: string;
    name: string;
    episodes: MovieEpisode[];
};

export default function DetailScreen() {
    const router = useRouter();
    const params = useLocalSearchParams<{
        id?: string | string[];
        sourceId?: string | string[];
        movieId?: string | string[];
        episodeId?: string | string[];
        episodeName?: string | string[];
        lineId?: string | string[];
        resumePosition?: string | string[];
    }>();

    const id = getRouteValue(params.id);
    const sourceId = getRouteValue(params.sourceId);
    const movieId = getRouteValue(params.movieId);
    const requestedEpisodeId = getRouteValue(params.episodeId);
    const requestedEpisodeName = getRouteValue(params.episodeName);
    const requestedLineId = getRouteValue(params.lineId);
    const resumePosition = getRouteValue(params.resumePosition);
    const isSourceRoute = Boolean(sourceId || movieId);

    const { setIsHidden } = useContext(TabBarVisibilityContext);

    useEffect(() => {
        setIsHidden(true);
        return () => setIsHidden(false);
    }, [setIsHidden]);

    const [movie, setMovie] = useState<any>(null);
    const [sourceDetail, setSourceDetail] = useState<MovieDetail | null>(null);
    const [sourceRecord, setSourceRecord] = useState<MovieSourceRecord | null>(null);
    const [sourceLoadError, setSourceLoadError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [playbackLoading, setPlaybackLoading] = useState(false);

    const [activeEpisode, setActiveEpisode] = useState(1);
    const [activeLine, setActiveLine] = useState(0);

    const [scrollY] = useState(() => new Animated.Value(0));

    useEffect(() => {
        let isMounted = true;

        const loadDetail = async () => {
            setLoading(true);
            setSourceLoadError(null);

            if (isSourceRoute) {
                if (!sourceId || !movieId) {
                    if (isMounted) {
                        setSourceLoadError('片源参数不完整，无法加载影片。');
                        setLoading(false);
                    }
                    return;
                }

                try {
                    const entries = await listMovieSourceRuntimeInfo();

                    const entry = entries.find(
                        (item) => String(item.source.id) === sourceId
                    );

                    if (!entry) {
                        throw new Error('找不到该片源，或该片源尚未启用。');
                    }

                    if (entry.runtime.adapterId !== 'cjys') {
                        throw new Error('当前影片没有匹配到初见影视适配器。');
                    }

                    const item: MovieItem = {
                        id: movieId,
                        sourceId: entry.source.id,
                        sourceKey: entry.source.site_key,
                        title: movieId,
                        posterUrl: null,
                        detailUrl: null,
                        year: null,
                        remarks: null,
                    };

                    const data = await getSourceMovieDetail(entry.source, item);

                    if (!isMounted) return;

                    setSourceRecord(entry.source);
                    setSourceDetail(data);
                    setMovie(null);

                    const lineKeys = Array.from(new Set(
                        data.episodes.map(
                            (episode) =>
                                episode.lineId || episode.lineName || 'default'
                        )
                    ));

                    const matchedEpisode = data.episodes.find(
                        (episode) =>
                            (requestedEpisodeId
                                && episode.id === requestedEpisodeId)
                            || (requestedEpisodeName
                                && episode.name === requestedEpisodeName)
                    );

                    const matchedLineKey = matchedEpisode
                        ? matchedEpisode.lineId
                            || matchedEpisode.lineName
                            || 'default'
                        : requestedLineId || lineKeys[0];

                    const restoredLineIndex = Math.max(
                        0,
                        lineKeys.indexOf(matchedLineKey || 'default')
                    );

                    const restoredLineKey = lineKeys[restoredLineIndex];
                    const restoredEpisodes = data.episodes.filter(
                        (episode) =>
                            (episode.lineId || episode.lineName || 'default')
                            === restoredLineKey
                    );

                    const restoredEpisodeIndex = matchedEpisode
                        ? restoredEpisodes.findIndex(
                            (episode) => episode.id === matchedEpisode.id
                        )
                        : 0;

                    setActiveLine(restoredLineIndex);
                    setActiveEpisode(
                        restoredEpisodeIndex >= 0
                            ? restoredEpisodeIndex + 1
                            : 1
                    );
                } catch (error) {
                    console.error('初见影视详情加载失败:', error);

                    if (isMounted) {
                        setSourceLoadError(
                            error instanceof Error
                                ? error.message
                                : '初见影视详情加载失败，请稍后重试。'
                        );
                    }
                } finally {
                    if (isMounted) setLoading(false);
                }

                return;
            }

            setSourceDetail(null);
            setSourceRecord(null);

            if (!id) {
                if (isMounted) {
                    setMovie(FALLBACK_MOVIE);
                    setLoading(false);
                }
                return;
            }

            try {
                const fetchPromise = fetchMovieDetails(id);
                const timeoutPromise = new Promise((_, reject) =>
                    setTimeout(() => reject(new Error('请求超时')), 5000)
                );

                const data: any = await Promise.race([
                    fetchPromise,
                    timeoutPromise,
                ]);

                if (isMounted) setMovie(data);
            } catch (error) {
                console.error('获取 TMDB 详情失败，使用兜底数据:', error);
                if (isMounted) setMovie(FALLBACK_MOVIE);
            } finally {
                if (isMounted) setLoading(false);
            }
        };

        loadDetail();

        return () => {
            isMounted = false;
        };
    }, [id, sourceId, movieId, isSourceRoute, requestedEpisodeId, requestedEpisodeName, requestedLineId]);

    const imageTranslateY = scrollY.interpolate({
        inputRange: [0, HEADER_HEIGHT],
        outputRange: [0, HEADER_HEIGHT * 0.4],
        extrapolate: 'clamp',
    });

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

    if (sourceLoadError) {
        return (
            <View style={[styles.container, { justifyContent: 'center', alignItems: 'center', paddingHorizontal: 30 }]}>
                <Text style={{ color: '#fff', fontSize: 16, textAlign: 'center' }}>
                    {sourceLoadError}
                </Text>
                <TouchableOpacity
                    style={{ marginTop: 20, paddingHorizontal: 24, paddingVertical: 12 }}
                    onPress={() => router.back()}
                >
                    <Text style={{ color: '#fff' }}>返回</Text>
                </TouchableOpacity>
            </View>
        );
    }

    const displayMovie = sourceDetail
        ? {
            title: sourceDetail.title,
            overview: sourceDetail.overview,
            release_date: sourceDetail.year || '',
            production_countries: [],
            status: 'Released',
            vote_average: 0,
            backdrop_path: sourceDetail.posterUrl,
            poster_path: sourceDetail.posterUrl,
            credits: { crew: [], cast: [] },
        }
        : movie || FALLBACK_MOVIE;

    const releaseYear = sourceDetail?.year
        || (displayMovie.release_date
            ? displayMovie.release_date.split('-')[0]
            : '未知年份');

    const country = sourceDetail
        ? '影视资源'
        : displayMovie.production_countries?.[0]?.name || '未知地区';

    const statusText = sourceDetail
        ? '可播放'
        : displayMovie.status === 'Released' ? '已完结' : '连载中';

    const rating = sourceDetail
        ? '暂无'
        : displayMovie.vote_average
            ? displayMovie.vote_average.toFixed(1)
            : '暂无';

    const crew = displayMovie.credits?.crew || [];
    const cast = displayMovie.credits?.cast || [];
    const director = crew.find((c: any) => c.job === 'Director');

    const displayCast = [
        ...(director ? [{
            id: director.id,
            name: director.name,
            role: '导演',
            profile_path: director.profile_path
        }] : []),
        ...cast.slice(0, 5).map((c: any) => ({
            id: c.id,
            name: c.name,
            role: c.character || '演员',
            profile_path: c.profile_path
        }))
    ];

    const sourceLines: SourceLine[] = [];

    if (sourceDetail) {
        const lineMap = new Map<string, SourceLine>();

        sourceDetail.episodes.forEach((episode) => {
            const key = episode.lineId || episode.lineName || 'default';
            const existing = lineMap.get(key);

            if (existing) {
                existing.episodes.push(episode);
            } else {
                lineMap.set(key, {
                    key,
                    name: episode.lineName || `线路${lineMap.size + 1}`,
                    episodes: [episode],
                });
            }
        });

        sourceLines.push(...lineMap.values());
    }

    const currentSourceLine = sourceLines[activeLine] || sourceLines[0];

    const bgImageUri = sourceDetail?.posterUrl
        || getPosterUrl(
            displayMovie.backdrop_path || displayMovie.poster_path,
            'w780'
        )
        || displayMovie.backdrop_path
        || FALLBACK_MOVIE.backdrop_path;

    const episodes = sourceDetail
        ? (currentSourceLine?.episodes || []).map((episode, index) => ({
            id: index + 1,
            title: episode.name,
            img: bgImageUri,
        }))
        : [1, 2, 3, 4, 5, 6].map((num) => ({
            id: num,
            title: `第 ${num} 集`,
            img: bgImageUri,
        }));

    const playSelectedEpisode = async () => {
        if (!sourceDetail || !sourceRecord) {
            Alert.alert('暂不可播放', '当前影片没有可用的播放源。');
            return;
        }

        const selectedEpisode = currentSourceLine?.episodes[activeEpisode - 1];

        if (!selectedEpisode) {
            Alert.alert('暂无剧集', '当前线路没有可播放的剧集。');
            return;
        }

        if (playbackLoading) return;

        try {
            setPlaybackLoading(true);

            const playback = await getSourcePlayback(
                sourceRecord,
                selectedEpisode
            );

            router.push({
                pathname: '/player',
                params: {
                    url: playback.url,
                    headers: JSON.stringify(playback.headers || {}),
                    sourceId: String(sourceRecord.id),
                    movieId: sourceDetail.id,
                    sourceKey: sourceDetail.sourceKey,
                    sourceName: sourceRecord.name,
                    movieTitle: sourceDetail.title,
                    posterUrl: sourceDetail.posterUrl || '',
                    year: sourceDetail.year || '',
                    episodeId: selectedEpisode.id,
                    episodeName: selectedEpisode.name,
                    lineId: selectedEpisode.lineId || '',
                    lineName: selectedEpisode.lineName || '',
                    resumePosition: resumePosition || '0',
                },
            });
        } catch (error) {
            console.error('获取播放地址失败:', error);

            Alert.alert(
                '播放地址获取失败',
                error instanceof Error
                    ? error.message
                    : '暂时无法获取播放地址，请稍后重试。'
            );
        } finally {
            setPlaybackLoading(false);
        }
    };

    const lineOptions = sourceDetail
        ? sourceLines.map((line) => line.name)
        : LINES;

    return (
        <View style={styles.container}>
            <StatusBar barStyle="light-content" />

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
                bounces={false}
                overScrollMode="never"
                onScroll={Animated.event(
                    [{ nativeEvent: { contentOffset: { y: scrollY } } }],
                    { useNativeDriver: true }
                )}
            >
                <View style={styles.headerSection}>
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
                        <Text style={styles.mainTitle} numberOfLines={1} adjustsFontSizeToFit>
                            {displayMovie.title}
                        </Text>

                        <View style={styles.tagsRow}>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{releaseYear}</Text></View>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{country}</Text></View>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{statusText}</Text></View>
                        </View>

                        <View style={styles.sourceTag}>
                            <Text style={styles.sourceTagText}>
                                {sourceDetail ? '💥 初见影视 | 点播 💥' : `💥 TMDB | 评分: ${rating} 💥`}
                            </Text>
                        </View>

                        <Text style={styles.description} numberOfLines={3}>
                            {displayMovie.overview || '暂无简介...'}
                        </Text>
                    </View>
                </View>

                <View style={styles.contentBody}>
                    <TouchableOpacity
                        style={styles.playBtn}
                        activeOpacity={0.8}
                        onPress={playSelectedEpisode}
                        disabled={playbackLoading}
                    >
                        {playbackLoading
                            ? <ActivityIndicator size="small" color="#000" />
                            : <Ionicons name="play" size={20} color="#000" />
                        }
                        <Text style={styles.playBtnText}>
                            {playbackLoading
                                ? '正在获取播放地址...'
                                : `播放 · 第${String(activeEpisode).padStart(2, '0')}集`}
                        </Text>
                    </TouchableOpacity>

                    <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>演职员</Text>
                        <Text style={styles.sectionCount}>{displayCast.length}</Text>
                    </View>

                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={styles.castScroll}
                        contentContainerStyle={{ paddingHorizontal: 20 }}
                    >
                        {displayCast.map((castItem: any) => (
                            <View key={castItem.id} style={styles.castItem}>
                                <Image
                                    source={{
                                        uri: getPosterUrl(castItem.profile_path, 'w185')
                                            || 'https://via.placeholder.com/150'
                                    }}
                                    style={styles.castAvatar}
                                />
                                <Text style={styles.castName} numberOfLines={1}>{castItem.name}</Text>
                                <Text style={styles.castRole} numberOfLines={1}>{castItem.role}</Text>
                            </View>
                        ))}
                    </ScrollView>

                    <Text style={[styles.sectionTitle, { paddingHorizontal: 20, marginBottom: 10 }]}>
                        选择线路
                    </Text>

                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={{ marginBottom: 20 }}
                        contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}
                    >
                        {lineOptions.map((line, index) => (
                            <TouchableOpacity
                                key={sourceDetail ? sourceLines[index].key : index}
                                style={[
                                    styles.lineBtn,
                                    activeLine === index && styles.lineBtnActive
                                ]}
                                onPress={() => {
                                    setActiveLine(index);
                                    setActiveEpisode(1);
                                }}
                            >
                                <Text style={[
                                    styles.lineBtnText,
                                    activeLine === index && styles.lineBtnTextActive
                                ]}>
                                    {line}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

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
                                <Text style={styles.controlBtnText}>全部剧集 ({episodes.length})</Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={styles.epNumScroll}
                        contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}
                    >
                        {episodes.map((ep) => (
                            <TouchableOpacity
                                key={ep.id}
                                style={[
                                    styles.epNumBtn,
                                    activeEpisode === ep.id && styles.epNumBtnActive
                                ]}
                                onPress={() => setActiveEpisode(ep.id)}
                            >
                                <Text style={[
                                    styles.epNumText,
                                    activeEpisode === ep.id && styles.epNumTextActive
                                ]}>
                                    {ep.id}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        style={styles.previewScroll}
                        contentContainerStyle={{ paddingHorizontal: 20, gap: 15 }}
                    >
                        {episodes.map((ep) => {
                            const isActive = activeEpisode === ep.id;

                            return (
                                <TouchableOpacity
                                    key={ep.id}
                                    style={styles.previewCard}
                                    activeOpacity={0.8}
                                    onPress={() => setActiveEpisode(ep.id)}
                                >
                                    <View style={[
                                        styles.previewImgContainer,
                                        isActive && styles.previewImgContainerActive
                                    ]}>
                                        <Image source={{ uri: ep.img }} style={styles.previewImg} />
                                        <View style={styles.previewGradient} />
                                        <View style={styles.epBadge}>
                                            <Ionicons name="play" size={10} color="#fff" />
                                            <Text style={styles.epBadgeText}>
                                                E{ep.id.toString().padStart(2, '0')}
                                            </Text>
                                        </View>
                                        <Text style={styles.watermark}>优享(日间用)</Text>
                                    </View>
                                    <Text style={styles.previewDesc}>
                                        {releaseYear} · 第{ep.id}集
                                    </Text>
                                    <Text style={styles.previewTitle}>{ep.title}</Text>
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