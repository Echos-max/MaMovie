import { readPlayerOptions, readWatchProgress } from '@/services/database';
import { episodeSeasons, findEpisode, groupEpisodeLines, sameEpisode } from '@/services/episode-navigation';
import React, { useEffect, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    Image,
    ScrollView,
    TouchableOpacity,
    StatusBar,
    useWindowDimensions,
    Animated,
    ActivityIndicator,
    Alert,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { openBrowserAsync } from 'expo-web-browser';
import { findPlayableCatalog, resolveFallback, type ResolvedEpisode } from '@/services/playback-routing';
import { rememberPlayback } from '@/services/playback-session';
import { VodWebInteractionRequired } from '@/services/source-adapters/vod-playback-resolver';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { GlassButton } from '@/components/liquid-glass';
import { EpisodeGrid } from '@/components/episode-grid';
import { FormSheet } from '@/components/form-sheet';
import { fetchMovieDetails, getPosterUrl, matchEpisodeInfo, tmdbImageUrl, vodBackdropUrl } from '@/services/tmdb';
import { useVodMetadata } from '@/hooks/use-vod-metadata';
import { ArtworkImage } from '@/components/movie-artwork';
import { parseWorkTitle, movieAliasesFromRoute } from '@/services/movie-identity';
import type { MovieDetail, MovieItem, PlaybackResult } from '@/types/source-adapter';
import type { MovieSourceRecord } from '@/types/subscription';
import { listMovieSourceRuntimeInfo } from '@/services/source-library';
import {
    getSourceMovieDetail,
    getSourcePlayback,
} from '@/services/source-adapter-runtime';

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

export default function DetailScreen() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const { width, height } = useWindowDimensions();
    const heroHeight = Math.max(325, Math.min(height * 0.57, width * 1.35));
    const params = useLocalSearchParams<{
        id?: string | string[];
        sourceId?: string | string[];
        movieId?: string | string[];
        episodeId?: string | string[];
        episodeName?: string | string[];
        lineId?: string | string[];
        resumePosition?: string | string[];
        title?: string | string[];
        posterUrl?: string | string[];
        year?: string | string[];
        aliases?: string | string[];
        remarks?: string | string[];
        detailUrl?: string | string[];
    }>();

    const id = getRouteValue(params.id);
    const sourceId = getRouteValue(params.sourceId);
    const movieId = getRouteValue(params.movieId);
    const requestedEpisodeId = getRouteValue(params.episodeId);
    const requestedEpisodeName = getRouteValue(params.episodeName);
    const requestedLineId = getRouteValue(params.lineId);
    const resumePosition = getRouteValue(params.resumePosition);
    const routeTitle = getRouteValue(params.title);
    const routePosterUrl = getRouteValue(params.posterUrl);
    const routeYear = getRouteValue(params.year);
    const routeAliases = getRouteValue(params.aliases);
    const routeRemarks = getRouteValue(params.remarks);
    const routeDetailUrl = getRouteValue(params.detailUrl);
    const isSourceRoute = Boolean(sourceId || movieId);

    const [movie, setMovie] = useState<any>(null);
    const playbackRequest = React.useRef(0);
    const webInteraction = React.useRef<AbortController | null>(null);
    useEffect(() => () => {
        playbackRequest.current++;
        webInteraction.current?.abort();
    }, [sourceId, movieId]);
    const [sourceDetail, setSourceDetail] = useState<MovieDetail | null>(null);
    const [effectiveDetailUrl, setEffectiveDetailUrl] = useState(routeDetailUrl);
    const [sourceRecord, setSourceRecord] = useState<MovieSourceRecord | null>(null);
    const [sourceLoadError, setSourceLoadError] = useState<string | null>(null);
    const [loading, setLoading] = useState(true);
    const [playbackLoading, setPlaybackLoading] = useState(false);
    const [reverseEpisodes, setReverseEpisodes] = useState(false);

    const [activeEpisode, setActiveEpisode] = useState(1);
    const [activeLine, setActiveLine] = useState(0);
    const [episodeSheet, setEpisodeSheet] = useState(false);

    const [scrollY] = useState(() => new Animated.Value(0));
    const defaultSeason = parseWorkTitle(sourceDetail?.title || routeTitle || '').season ?? 1;
    const sourceLines = groupEpisodeLines(sourceDetail?.episodes ?? []);
    const currentSourceLine = sourceLines[activeLine] || sourceLines[0];
    const groups = episodeSeasons(currentSourceLine?.episodes ?? [], defaultSeason);
    const seasons = [...groups.keys()].sort((a, b) => a - b);
    const season = seasons.find(value => groups.get(value)?.some(entry => entry.index === activeEpisode - 1))
        ?? seasons[0] ?? defaultSeason;
    const seasonEntries = groups.get(season) ?? [];
    const { metadata, scraping, episodeInfo, scrapeDetails } = useVodMetadata(
        !loading && !sourceLoadError ? sourceDetail : null, season,
    );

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

                    const item: MovieItem = {
                        id: movieId,
                        sourceId: entry.source.id,
                        sourceKey: entry.source.site_key,
                        title: routeTitle || movieId,
                        posterUrl: routePosterUrl || null,
                        detailUrl: routeDetailUrl || null,
                        year: routeYear || null,
                        aliases: movieAliasesFromRoute(routeAliases),
                        remarks: routeRemarks || null,
                    };

                    const [original, progress] = await Promise.all([
                        getSourceMovieDetail(entry.source, item),
                        readWatchProgress(entry.source.id, movieId).catch(() => null),
                    ]);

                    if (!isMounted) return;

                    let selectedSource = entry.source;
                    let data = original;
                    let latest = progress;
                    let detailUrl = routeDetailUrl;
                    let preferredLine = '';
                    if (!original.episodes.length && original.title && !original.officialWatchUrl) {
                        // Keep the original metadata visible while looking for an in-app playlist.
                        setSourceRecord(entry.source);
                        setSourceDetail(original);
                        setLoading(false);
                        const match = await findPlayableCatalog({
                            ...item, title: original.title, aliases: original.aliases ?? item.aliases,
                            year: original.year || item.year,
                        }, () => isMounted);
                        if (!isMounted) return;
                        if (match) {
                            selectedSource = match.source;
                            preferredLine = match.firstLine;
                            data = { ...match.detail, posterUrl: match.detail.posterUrl || original.posterUrl,
                                overview: match.detail.overview || original.overview };
                            detailUrl = match.movie.detailUrl || '';
                            latest = await readWatchProgress(selectedSource.id, data.id).catch(() => null);
                            if (!isMounted) return;
                        }
                    }
                    setEffectiveDetailUrl(detailUrl);
                    setSourceRecord(selectedSource);
                    setSourceDetail({ ...data, aliases: data.aliases?.length ? data.aliases : item.aliases });
                    setMovie(null);

                    const lineKeys = Array.from(new Set(
                        data.episodes.map(
                            (episode) =>
                                episode.lineId || episode.lineName || 'default'
                        )
                    ));

                    const matchedEpisode = !preferredLine && (requestedEpisodeId || requestedEpisodeName)
                        ? findEpisode(data.episodes, requestedEpisodeId, requestedEpisodeName, requestedLineId)
                        : findEpisode(data.episodes, latest?.episode_id, latest?.episode_name, latest?.line_id || '');

                    const matchedLineKey = matchedEpisode
                        ? matchedEpisode.lineId
                            || matchedEpisode.lineName
                            || 'default'
                        : preferredLine || requestedLineId || lineKeys[0];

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
                    console.error('影视源详情加载失败:', error);

                    if (isMounted) {
                        setSourceLoadError(
                            error instanceof Error
                                ? error.message
                                : '影视源详情加载失败，请稍后重试。'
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
    }, [id, sourceId, movieId, isSourceRoute, requestedEpisodeId, requestedEpisodeName, requestedLineId, routeTitle, routePosterUrl, routeYear, routeRemarks, routeDetailUrl, routeAliases]);

    const imageTranslateY = scrollY.interpolate({
        inputRange: [0, heroHeight],
        outputRange: [0, heroHeight * 0.4],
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
            overview: metadata?.overview || sourceDetail.overview,
            release_date: metadata?.release_date || metadata?.first_air_date || sourceDetail.year || '',
            production_countries: metadata?.production_countries,
            status: 'Released',
            vote_average: metadata?.vote_average || sourceDetail.rating || 0,
            backdrop_path: metadata?.backdrop_path,
            poster_path: metadata?.poster_path,
            credits: metadata?.credits || { crew: [], cast: [] },
        }
        : movie || FALLBACK_MOVIE;

    const releaseYear = sourceDetail?.year
        || (displayMovie.release_date
            ? displayMovie.release_date.split('-')[0]
            : '未知年份');

    const country = displayMovie.production_countries?.[0]?.name || sourceDetail?.region || (sourceDetail ? '影视资源' : '未知地区');

    const statusText = sourceDetail
        ? (sourceDetail.episodes.length ? '可选集' : '暂无线路')
        : displayMovie.status === 'Released' ? '已完结' : '连载中';

    const rating = displayMovie.vote_average ? displayMovie.vote_average.toFixed(1) : '暂无';

    const crew = displayMovie.credits?.crew || [];
    const cast = displayMovie.credits?.cast || [];
    const director = crew.find((c: any) => c.job === 'Director');

    const displayCast = [
        ...(director ? [{
            id: `director-${director.id}`,
            name: director.name,
            role: '导演',
            profile_path: director.profile_path
        }] : (sourceDetail?.directors ?? []).slice(0, 1).map(name => ({ id: `director-${name}`, name, role: '导演', profile_path: null }))),
        ...(cast.length ? cast.slice(0, 5).map((c: any) => ({
            id: c.id,
            name: c.name,
            role: c.character || '演员',
            profile_path: c.profile_path
        })) : (sourceDetail?.actors ?? []).slice(0, 5).map(name => ({ id: `actor-${name}`, name, role: '演员', profile_path: null })))
    ];

    const backdropUrl = sourceDetail
        ? vodBackdropUrl(metadata)
        : getPosterUrl(displayMovie.backdrop_path || displayMovie.poster_path, 'w780');
    const fallbackBackdrop = sourceDetail?.posterUrl || routePosterUrl;
    const episodeBackdrop = backdropUrl || fallbackBackdrop;

    const episodes = sourceDetail
        ? seasonEntries.map(({ episode, index, label }) => {
            const details = matchEpisodeInfo(episode.name, season, episodeInfo);
            return { id: index + 1, label, title: details?.name || episode.name, overview: details?.overview,
                img: tmdbImageUrl(details?.still_path, 'w300') || episodeBackdrop };
        })
        : [1, 2, 3, 4, 5, 6].map((num) => ({
            id: num,
            label: String(num),
            title: `第 ${num} 集`,
            img: episodeBackdrop,
            overview: undefined,
        }));

    const orderedEpisodes = reverseEpisodes ? [...episodes].reverse() : episodes;
    const reportedMedia = `${routeRemarks ?? ''} ${currentSourceLine?.name ?? ''}`;
    const mediaBadges = [
        /\b(?:4K|2160p)\b/i.test(reportedMedia) ? '4K' : /\b1080p\b/i.test(reportedMedia) ? '1080p' : '',
        /\bHDR10\+/i.test(reportedMedia) ? 'HDR10+' : /\bHDR10\b/i.test(reportedMedia) ? 'HDR10' : '',
        /杜比视界|Dolby Vision/i.test(reportedMedia) ? '杜比视界' : '',
    ].filter(Boolean);
    const officialWatchUrl = sourceDetail?.officialWatchUrl;
    const usesWebPlaylist = Boolean((sourceDetail?.webPlaylist || officialWatchUrl) && episodes.length === 0);

    const playSelectedEpisode = async () => {
        if (officialWatchUrl) {
            try {
                const url = new URL(officialWatchUrl);
                if (url.protocol !== 'https:' || url.username || url.password) throw new Error('无效的官网网址');
                await openBrowserAsync(url.href);
            } catch { Alert.alert('暂时无法打开官网'); }
            return;
        }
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

        const request = ++playbackRequest.current;
        const active = () => request === playbackRequest.current;
        try {
            setPlaybackLoading(true);
            let route: ResolvedEpisode | undefined;
            let playback: PlaybackResult | undefined;
            try {
                playback = await getSourcePlayback(sourceRecord, selectedEpisode);
            } catch (error) {
                if (!active() || usesWebPlaylist) throw error;
                const work: MovieItem = {
                    sourceId: sourceRecord.id, sourceKey: sourceRecord.site_key, id: sourceDetail.id,
                    title: sourceDetail.title, aliases: sourceDetail.aliases, year: sourceDetail.year || routeYear || null,
                    detailUrl: effectiveDetailUrl || null, posterUrl: sourceDetail.posterUrl, remarks: routeRemarks || null,
                };
                const preferences = await readPlayerOptions().catch(() => null);
                if (active() && preferences?.autoFallback !== false) {
                    route = await resolveFallback(work, selectedEpisode, active, { source: sourceRecord, detail: sourceDetail });
                }
                if (route) {
                    playback = route.playback;
                } else {
                    if (!(error instanceof VodWebInteractionRequired) || !active()) throw error;
                    const accepted = await new Promise<boolean>(resolve => {
                        Alert.alert('在应用内操作播放页', `请在 ${error.host} 的播放页完成提示，再点击播放。`, [
                            { text: '取消', style: 'cancel', onPress: () => resolve(false) },
                            { text: '打开播放页', onPress: () => resolve(true) },
                        ]);
                    });
                    if (!accepted || !active()) return;
                    const controller = new AbortController();
                    webInteraction.current = controller;
                    try { playback = await error.open(controller.signal); }
                    finally { if (webInteraction.current === controller) webInteraction.current = null; }
                }
            }
            if (!active() || !playback) return;
            if (playback.kind === 'web-page') {
                throw new Error('该线路没有提供应用内播放地址。');
            }

            const saved = await readWatchProgress(
                sourceRecord.id, sourceDetail.id, selectedEpisode.id, selectedEpisode.lineId
            ).catch(() => null);
            if (!active()) return;
            const requested = selectedEpisode.id === requestedEpisodeId
                && (!requestedLineId || selectedEpisode.lineId === requestedLineId);
            const position = saved
                ? (saved.completed || saved.episode_name !== selectedEpisode.name ? 0 : saved.current_time)
                : (requested ? Number(resumePosition) || 0 : 0);
            const target = route?.episode ?? selectedEpisode;

            router.push({
                pathname: '/player',
                params: {
                    playbackId: rememberPlayback(playback),
                    sourceId: String(route?.source.id ?? sourceRecord.id),
                    movieId: route?.movie.id ?? sourceDetail.id,
                    sourceKey: route?.source.site_key ?? sourceDetail.sourceKey,
                    sourceName: route?.source.name ?? sourceRecord.name,
                    movieTitle: route?.movie.title ?? sourceDetail.title,
                    aliases: JSON.stringify(route?.movie.aliases ?? sourceDetail.aliases ?? []),
                    posterUrl: route?.movie.posterUrl || sourceDetail.posterUrl || '',
                    year: route?.movie.year || sourceDetail.year || routeYear || '',
                    episodeId: target.id,
                    episodeName: target.name,
                    lineId: target.lineId || '',
                    lineName: target.lineName || '',
                    triedSources: JSON.stringify(route?.triedSources ?? []),
                    triedLines: JSON.stringify(route?.triedLines ?? []),
                    resumePosition: String(position),
                    detailUrl: route ? route.movie.detailUrl || '' : effectiveDetailUrl || '',
                },
            });
        } catch (error) {
            if (!active()) return;

            Alert.alert(
                '播放地址获取失败',
                error instanceof Error
                    ? error.message
                    : '暂时无法获取播放地址，请稍后重试。'
            );
        } finally {
            if (active()) setPlaybackLoading(false);
        }
    };

    const lineOptions = sourceDetail
        ? sourceLines.map((line) => line.name)
        : LINES;

    return (
        <View style={styles.container}>
            <StatusBar barStyle="light-content" />

            <ArtworkImage primary={backdropUrl} fallback={fallbackBackdrop} style={styles.fullScreenBg} blurRadius={80} />
            <View style={styles.backgroundOverlay} />

            <View style={[styles.topNav, { top: insets.top + 8, left: insets.left + 16 }]}>
                <GlassButton overMedia accessibilityLabel="返回" onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)')}>
                    <Ionicons name="chevron-back" size={22} color="#fff" />
                </GlassButton>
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
                <View style={[styles.headerSection, { minHeight: heroHeight, paddingTop: insets.top + 56 }]}>
                    <Animated.View style={[styles.bgImage, { transform: [{ translateY: imageTranslateY }] }]}>
                        <ArtworkImage primary={backdropUrl} fallback={fallbackBackdrop} style={StyleSheet.absoluteFill} />
                    </Animated.View>

                    <LinearGradient colors={['transparent', 'transparent', '#000C']} locations={[0, 0.27, 1]}
                        style={StyleSheet.absoluteFill} pointerEvents="none" />
                    <Animated.View style={[styles.darkMask, { opacity: overlayOpacity }]} pointerEvents="none" />

                    <View style={styles.headerInfo}>
                        <Text style={styles.mainTitle} accessibilityRole="header" numberOfLines={2}>
                            {displayMovie.title}
                        </Text>

                        <View style={styles.tagsRow}>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{releaseYear}</Text></View>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{country}</Text></View>
                            <View style={styles.tagPill}><Text style={styles.tagText}>{statusText}</Text></View>
                        </View>

                        <View style={styles.sourceTag}>
                            <Text style={styles.sourceTagText}>
                                {sourceDetail
                                    ? `${sourceRecord?.name || sourceDetail.sourceKey}${metadata ? ` · TMDB${metadata.vote_average ? ` ${rating}` : ''}` : ''}`
                                    : `TMDB · ${rating}`}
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
                                : officialWatchUrl ? '在官网观看' : usesWebPlaylist
                                    ? '暂无应用内线路'
                                    : `播放 · 第${String(activeEpisode).padStart(2, '0')}集`}
                        </Text>
                    </TouchableOpacity>

                    <View style={styles.sectionHeader}>
                        <Text style={styles.sectionTitle}>演职员</Text>
                        {sourceDetail ? (
                            <TouchableOpacity onPress={() => void scrapeDetails()} disabled={scraping} style={styles.controlBtn}>
                                <Text style={styles.controlBtnText}>{scraping ? '刮削中…' : 'TMDB 刮削'}</Text>
                            </TouchableOpacity>
                        ) : <Text style={styles.sectionCount}>{displayCast.length}</Text>}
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

                    {mediaBadges.length > 0 ? (
                        <View style={styles.episodeControls}>
                            <Text style={styles.seasonText}>片源标注 · {mediaBadges.join(' · ')}</Text>
                        </View>
                    ) : null}

                    {!usesWebPlaylist ? (
                        <>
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
                                            const current = currentSourceLine?.episodes[activeEpisode - 1];
                                            const target = current ? sourceLines[index]?.episodes.findIndex(
                                                episode => sameEpisode(current.name, episode.name, defaultSeason),
                                            ) ?? -1 : -1;
                                            setActiveLine(index);
                                            setActiveEpisode(target >= 0 ? target + 1 : 1);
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
                                <TouchableOpacity style={styles.seasonSelector} disabled={seasons.length < 2}
                                    onPress={() => setEpisodeSheet(true)}>
                                    <Text style={styles.seasonText}>{season === 0 ? '特别篇' : `第 ${season} 季`}</Text>
                                    {seasons.length > 1 && <Ionicons name="chevron-down" size={16} color="#fff" style={{ marginLeft: 4 }} />}
                                </TouchableOpacity>

                                <View style={styles.controlBtns}>
                                    <TouchableOpacity style={styles.controlBtn} onPress={() => setReverseEpisodes(value => !value)}>
                                        <Ionicons name={reverseEpisodes ? 'arrow-down' : 'arrow-up'} size={14} color="#fff" />
                                        <Text style={styles.controlBtnText}>{reverseEpisodes ? '倒序' : '正序'}</Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity style={styles.controlBtn} disabled={!seasonEntries.length} onPress={() => setEpisodeSheet(true)}>
                                        <Ionicons name="grid" size={14} color="#fff" />
                                        <Text style={styles.controlBtnText}>全部剧集 ({currentSourceLine?.episodes.length ?? 0})</Text>
                                    </TouchableOpacity>
                                </View>
                            </View>

                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                style={styles.epNumScroll}
                                contentContainerStyle={{ paddingHorizontal: 20, gap: 10 }}
                            >
                                {orderedEpisodes.map((ep) => (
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
                                            {ep.label}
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
                                {orderedEpisodes.map((ep) => {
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
                                                <ArtworkImage primary={ep.img} fallback={fallbackBackdrop} style={styles.previewImg} />
                                                <View style={styles.previewGradient} />
                                                <View style={styles.epBadge}>
                                                    <Ionicons name="play" size={10} color="#fff" />
                                                    <Text style={styles.epBadgeText}>
                                                        {ep.label}
                                                    </Text>
                                                </View>
                                                <Text style={styles.watermark}>优享(日间用)</Text>
                                            </View>
                                            <Text style={styles.previewDesc}>
                                                {releaseYear} · {season === 0 ? '特别篇' : `第 ${season} 季`}
                                            </Text>
                                            <Text style={styles.previewTitle}>{ep.title}</Text>
                                            {ep.overview ? <Text numberOfLines={2} style={styles.previewDesc}>{ep.overview}</Text> : null}
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>
                        </>
                    ) : null}

                    <View style={{ height: 80 }} />
                </View>
            </Animated.ScrollView>
            {episodeSheet && <FormSheet title="选季与剧集" onClose={() => setEpisodeSheet(false)}>
                {seasons.length > 1 && <ScrollView horizontal style={styles.seasonTabs}
                    contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
                    {seasons.map(value => <GlassButton key={value} accessibilityState={{ selected: value === season }}
                        onPress={() => setActiveEpisode((groups.get(value)?.[0]?.index ?? 0) + 1)}>
                        <Text style={[styles.seasonTab, value === season && styles.seasonTabSelected]}>
                            {value === 0 ? '特别篇' : `第 ${value} 季`}
                        </Text>
                    </GlassButton>)}
                </ScrollView>}
                <EpisodeGrid key={season} entries={reverseEpisodes ? [...seasonEntries].reverse() : seasonEntries}
                    current={activeEpisode - 1} onSelect={index => { setActiveEpisode(index + 1); setEpisodeSheet(false); }} />
            </FormSheet>}
        </View>
    );
}
const styles = StyleSheet.create({
    container: { flex: 1, width: '100%', backgroundColor: '#000' },

    // 全屏静态底色（永远在后面）
    fullScreenBg: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', opacity: 0.9 },
    backgroundOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.75)' },

    topNav: { position: 'absolute', zIndex: 100 },

    headerSection: {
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
        right: 0,
        bottom: 0,
    },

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
    seasonTabs: { flexGrow: 0, marginBottom: 10 },
    seasonTab: { color: '#666', paddingHorizontal: 10, fontWeight: '600' },
    seasonTabSelected: { color: '#1769D1' },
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
