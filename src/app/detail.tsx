import React, { useContext, useEffect } from 'react';
import { View, Text, StyleSheet, Image, ScrollView, TouchableOpacity, StatusBar, Dimensions } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Ionicons, Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import { TabBarVisibilityContext } from '@/components/app-tabs'; // 根据你的实际路径调整

const { width } = Dimensions.get('window');
const POSTER_WIDTH = width * 0.45;
const POSTER_HEIGHT = POSTER_WIDTH * 1.5;

export default function DetailScreen() {
    // 自动隐藏底部全局导航栏 (如果不需要可注释)
    const { setIsHidden } = useContext(TabBarVisibilityContext);
    useEffect(() => {
        setIsHidden(true);
        return () => setIsHidden(false);
    }, [setIsHidden]);

    return (
        <View style={styles.container}>
            <StatusBar barStyle="light-content" translucent backgroundColor="transparent" />

            <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ paddingBottom: 40 }}>

                {/* 顶部深色背景与海报 */}
                <View style={styles.topSection}>
                    {/* 渐变背景 */}
                    <LinearGradient
                        colors={['#2A1B12', '#110D0A', '#F9F9F9']}
                        locations={[0, 0.6, 1]}
                        style={StyleSheet.absoluteFillObject}
                    />

                    {/* 返回按钮 */}
                    <TouchableOpacity style={styles.backBtn}>
                        <Ionicons name="chevron-back" size={24} color="#fff" />
                    </TouchableOpacity>

                    {/* 居中海报与播放按钮 */}
                    <View style={styles.posterContainer}>
                        <Image
                            source={{ uri: 'https://picsum.photos/seed/xiaotan/400/600' }}
                            style={styles.poster}
                        />
                        <TouchableOpacity style={styles.playBtn}>
                            <Ionicons name="play" size={36} color="#fff" style={{marginLeft: 4}} />
                        </TouchableOpacity>
                    </View>
                </View>

                {/* 下半部分白色内容区 */}
                <View style={styles.contentSection}>

                    {/* 标题与信息 */}
                    <Text style={styles.title}>笑探太平镇</Text>
                    <Text style={styles.metaText}>
                        2026 · 剧情 / 喜剧 · <Text style={{color: '#FF5A5A'}}>💥 瓜子 · 秒播 💥</Text>
                    </Text>

                    {/* 操作按钮 (缓存、收藏) */}
                    <View style={styles.actionRow}>
                        <View style={styles.actionItem}>
                            <TouchableOpacity style={styles.actionBtn}>
                                <Feather name="arrow-down-circle" size={24} color="#000" />
                            </TouchableOpacity>
                            <Text style={styles.actionText}>缓存</Text>
                        </View>
                        <View style={styles.actionItem}>
                            <TouchableOpacity style={styles.actionBtn}>
                                <Feather name="heart" size={24} color="#000" />
                            </TouchableOpacity>
                            <Text style={styles.actionText}>收藏</Text>
                        </View>
                    </View>

                    {/* 简介 */}
                    <Text style={styles.descText} numberOfLines={3}>
                        毒舌探長陸靖淵被貶至太平鎮，成為四名性格迥異的女警的上司。起初他對這群新人百般嫌棄，卻在帶領她們辦案的過程中逐漸建立默契，攜手破解案件並尋求翻身機會。
                    </Text>
                    <TouchableOpacity>
                        <Text style={styles.moreText}>更多</Text>
                    </TouchableOpacity>

                    {/* 选集区 */}
                    <View style={styles.episodeHeader}>
                        <Text style={styles.sectionTitle}>选集 <Text style={styles.sectionCount}>3</Text></Text>
                        <View style={styles.episodeHeaderRight}>
                            <TouchableOpacity style={styles.sortBtn}>
                                <MaterialCommunityIcons name="arrow-up-down" size={20} color="#666" />
                            </TouchableOpacity>
                            <Text style={styles.warningText}>免费分享！切勿上当！</Text>
                            <TouchableOpacity style={styles.seasonBtn}>
                                <Text style={styles.seasonBtnText}>选季</Text>
                                <Ionicons name="chevron-down" size={16} color="#666" />
                            </TouchableOpacity>
                        </View>
                    </View>

                    {/* 选集按钮列表 */}
                    <View style={styles.episodeList}>
                        {['01', '02', '03'].map((ep, i) => (
                            <TouchableOpacity key={i} style={styles.episodeBtn}>
                                <Text style={styles.episodeBtnText}>{ep}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    {/* 演员区 */}
                    <Text style={[styles.sectionTitle, { marginTop: 30, marginBottom: 15 }]}>演员</Text>
                    <View style={styles.actorRow}>
                        <View style={styles.actorItem}>
                            <Image source={{ uri: 'https://picsum.photos/seed/luoyizhou/200' }} style={styles.actorAvatar} />
                            <Text style={styles.actorName}>罗一舟</Text>
                            <Text style={styles.actorPinyin}>Lu Jingyuan</Text>
                        </View>
                        <View style={styles.actorItem}>
                            <Image source={{ uri: 'https://picsum.photos/seed/xuanlu/200' }} style={styles.actorAvatar} />
                            <Text style={styles.actorName}>宣璐</Text>
                            <Text style={styles.actorPinyin}>Zhou Xuening</Text>
                        </View>
                    </View>

                    {/* 制片平台区 */}
                    <Text style={[styles.sectionTitle, { marginTop: 30, marginBottom: 15 }]}>制片与播出平台</Text>
                    <View style={styles.platformBox} />

                </View>
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#F9F9F9' },
    topSection: { height: 420, alignItems: 'center', justifyContent: 'center', position: 'relative' },
    backBtn: {
        position: 'absolute', top: 50, left: 20, zIndex: 10,
        width: 44, height: 44, borderRadius: 22, backgroundColor: 'rgba(255,255,255,0.2)',
        justifyContent: 'center', alignItems: 'center'
    },
    posterContainer: { position: 'absolute', bottom: 20, alignItems: 'center', justifyContent: 'center' },
    poster: { width: POSTER_WIDTH, height: POSTER_HEIGHT, borderRadius: 8 },
    playBtn: {
        position: 'absolute', width: 60, height: 60, borderRadius: 30,
        backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', alignItems: 'center',
        borderWidth: 1, borderColor: 'rgba(255,255,255,0.4)'
    },

    contentSection: { paddingHorizontal: 20, paddingTop: 10 },
    title: { fontSize: 26, fontWeight: 'bold', color: '#111', marginBottom: 8 },
    metaText: { fontSize: 14, color: '#666', marginBottom: 20 },

    actionRow: { flexDirection: 'row', marginBottom: 25, gap: 30 },
    actionItem: { alignItems: 'center' },
    actionBtn: {
        width: 50, height: 50, borderRadius: 25, borderWidth: 1, borderColor: '#DDD',
        justifyContent: 'center', alignItems: 'center', marginBottom: 6
    },
    actionText: { fontSize: 12, color: '#666' },

    descText: { fontSize: 15, color: '#444', lineHeight: 24, marginBottom: 5 },
    moreText: { fontSize: 14, fontWeight: 'bold', color: '#000', marginBottom: 30 },

    episodeHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 15 },
    sectionTitle: { fontSize: 20, fontWeight: 'bold', color: '#111' },
    sectionCount: { fontSize: 16, color: '#888', fontWeight: 'normal' },
    episodeHeaderRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    sortBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: '#DDD', justifyContent: 'center', alignItems: 'center' },
    warningText: { fontSize: 13, color: '#999' },
    seasonBtn: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: '#DDD', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
    seasonBtnText: { fontSize: 14, color: '#333', marginRight: 4 },

    episodeList: { flexDirection: 'row', gap: 15 },
    episodeBtn: {
        width: 80, height: 46, borderRadius: 8, borderWidth: 1, borderColor: '#E0E0E0',
        justifyContent: 'center', alignItems: 'center', backgroundColor: '#fff'
    },
    episodeBtnText: { fontSize: 16, color: '#333', fontWeight: '500' },

    actorRow: { flexDirection: 'row', gap: 30 },
    actorItem: { alignItems: 'center', width: 70 },
    actorAvatar: { width: 70, height: 70, borderRadius: 35, marginBottom: 8 },
    actorName: { fontSize: 15, fontWeight: 'bold', color: '#111', marginBottom: 2 },
    actorPinyin: { fontSize: 11, color: '#999', textAlign: 'center' },

    platformBox: { width: '100%', height: 60, backgroundColor: '#EAEAEA', borderRadius: 8 }
});