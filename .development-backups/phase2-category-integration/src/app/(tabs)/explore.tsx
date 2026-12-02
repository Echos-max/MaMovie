import React, { useState } from 'react';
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
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

const { width } = Dimensions.get('window');
const ITEM_WIDTH = (width - 40 - 20) / 3;

const PRIMARY_TABS = ['电影', '剧集', '番剧', '日韩', '欧美'];
const FILTER_OPTIONS = {
  region: ['全部', '中国大陆', '中国香港', '中国台湾', '美国', '韩国'],
  year: ['全部', '2026', '2025', '2024', '2023', '2022'],
  language: ['全部', '国语', '英语', '粤语', '日语', '韩语'],
  sort: ['默认', '时间', '人气', '评分'],
};

const MOVIES = [
  { id: '1', title: '欢迎来龙餐馆', img: 'https://picsum.photos/seed/rest1/300/450' },
  { id: '2', title: '误杀瞒天记 3', img: 'https://picsum.photos/seed/drishyam/300/450' },
  { id: '3', title: '编个丈夫', img: 'https://picsum.photos/seed/wicker/300/450' },
  { id: '4', title: '寒战 1994', img: 'https://picsum.photos/seed/coldwar/300/450' },
  { id: '5', title: '突如其来 Soud...', img: 'https://picsum.photos/seed/soud/300/450' },
  { id: '6', title: '谜一样的双眼', img: 'https://picsum.photos/seed/eyes/300/450' },
  { id: '7', title: '蚊子海湾', img: 'https://picsum.photos/seed/bowl/300/450' },
  { id: '8', title: '战争机器', img: 'https://picsum.photos/seed/war/300/450' },
  { id: '9', title: '峡湾', img: 'https://picsum.photos/seed/fjord/300/450' },
];

const DROPDOWN_MENU = [
  '豆瓣|首页', '日期:20261127', '配置|中心', '我的|网盘',
  '玩偶|4K', '多多|4K', '虎斑|4K', '木偶|4K',
  '快映|4K', '蜡笔|4K', '花卷|4K', '观影|4K', '七味|4K'
];

export default function DiscoverScreen() {
  const router = useRouter();
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [activePrimaryTab, setActivePrimaryTab] = useState('电影');

  const [filters, setFilters] = useState({
    region: '全部',
    year: '全部',
    language: '全部',
    sort: '默认',
  });

  const handleFilterSelect = (key: keyof typeof filters, value: string) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  };

  return (
      <View style={styles.container}>
        <StatusBar barStyle="dark-content" />

        {/* 1. 顶部 Header (固定) */}
        <View style={styles.header}>
          {/*此处时订阅下的片源选项*/}
          <TouchableOpacity
              style={styles.leftHeaderBtn}
              onPress={() => setIsMenuOpen(!isMenuOpen)}
              activeOpacity={0.7}
          >
            <Ionicons name="copy-outline" size={18} color="#000" style={{marginRight: 6}} />
            <Text style={styles.leftHeaderText}>立播 | 4K</Text>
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

        {/* 下拉菜单遮罩层 */}
        {isMenuOpen && (
            <TouchableOpacity
                style={styles.menuOverlay}
                activeOpacity={1}
                onPress={() => setIsMenuOpen(false)}
            >
              <View style={styles.dropdownMenu}>
                <ScrollView showsVerticalScrollIndicator={false}>
                  {DROPDOWN_MENU.map((item, index) => (
                      <TouchableOpacity key={index} style={styles.menuItem}>
                        <Text style={styles.menuItemText}>{item}</Text>
                      </TouchableOpacity>
                  ))}
                </ScrollView>
              </View>
            </TouchableOpacity>
        )}

        {/* 2. 一级分类 (固定) */}
        <View style={styles.primaryTabs}>
          {PRIMARY_TABS.map(tab => (
              <TouchableOpacity key={tab} onPress={() => setActivePrimaryTab(tab)}>
                <Text style={[
                  styles.primaryTabText,
                  activePrimaryTab === tab && styles.primaryTabTextActive
                ]}>
                  {tab}
                </Text>
              </TouchableOpacity>
          ))}
        </View>

        {/* 3. 筛选条件组 (固定) */}
        <View style={styles.filterGroup}>
          <FilterRow
              label="地区"
              options={FILTER_OPTIONS.region}
              selected={filters.region}
              onSelect={(v: string) => handleFilterSelect('region', v)}
          />
          <FilterRow
              label="年份"
              options={FILTER_OPTIONS.year}
              selected={filters.year}
              onSelect={(v: string) => handleFilterSelect('year', v)}
          />
          <FilterRow
              label="语言"
              options={FILTER_OPTIONS.language}
              selected={filters.language}
              onSelect={(v: string) => handleFilterSelect('language', v)}
          />
          <FilterRow
              label="排序"
              options={FILTER_OPTIONS.sort}
              selected={filters.sort}
              onSelect={(v: string) => handleFilterSelect('sort', v)}
          />
        </View>

        {/* 4. 电影网格列表 (只在此区域内滚动) */}
        <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.scrollContent}
        >
          <View style={styles.movieGrid}>
            {MOVIES.map((movie, index) => (
                <TouchableOpacity
                    key={index}
                    style={styles.movieCard}
                    activeOpacity={0.8}
                    // 点击跳转到详情页，传入id
                    onPress={() => router.push(`/detail?id=${movie.id}`)}
                >
                  <View style={styles.imageContainer}>
                    <Image source={{ uri: movie.img }} style={styles.posterImage} />
                    <View style={styles.tagBadge}>
                      <Text style={styles.tagText}>已完结</Text>
                    </View>
                  </View>
                  <Text style={styles.movieTitle} numberOfLines={1}>{movie.title}</Text>
                </TouchableOpacity>
            ))}
          </View>
          {/* 底部留白，防止被悬浮栏遮挡 */}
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
  primaryTabs: { flexDirection: 'row', marginTop: 15, marginBottom: 20, gap: 20, paddingHorizontal: 20 },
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