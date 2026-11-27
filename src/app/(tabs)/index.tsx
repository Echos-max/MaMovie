import { useRouter } from 'expo-router';
import {
  ScrollView,
  StyleSheet,
  Text,
  Pressable,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const C = {
  bg: '#090B10',
  panel: '#141923',
  panel2: '#1B2330',
  text: '#F5F7FA',
  muted: '#8E98A8',
  accent: '#E7B66B',
  line: '#252D39',
};

const categories = ['电影', '电视剧', '动漫', '综艺'];

const picks = [
  { title: '光影之间', subtitle: '精选推荐 · 示例内容', mark: '影', color: '#574B68' },
  { title: '深海来信', subtitle: '科幻冒险 · 示例内容', mark: '海', color: '#24536B' },
  { title: '漫长旅途', subtitle: '剧情片 · 示例内容', mark: '旅', color: '#76513F' },
];

function PosterCard({
  item,
  onPress,
}: {
  item: (typeof picks)[number];
  onPress: () => void;
}) {
  return (
    <Pressable style={styles.posterCard} onPress={onPress}>
      <View style={[styles.posterArt, { backgroundColor: item.color }]}>
        <Text style={styles.posterMark}>{item.mark}</Text>
        <View style={styles.posterShade} />
        <Text style={styles.posterTag}>MARCO PICK</Text>
      </View>
      <Text style={styles.posterTitle}>{item.title}</Text>
      <Text style={styles.posterSubtitle}>{item.subtitle}</Text>
    </Pressable>
  );
}

export default function HomeScreen() {
  const router = useRouter();

  const openPlayer = () => router.push('/player');

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.topBar}>
          <View>
            <Text style={styles.brand}>MARCO<Text style={styles.brandDot}>.</Text></Text>
            <Text style={styles.brandSub}>MOVIE COLLECTION</Text>
          </View>
          <Pressable style={styles.searchButton} onPress={() => router.push('/search')}>
            <Text style={styles.searchIcon}>⌕</Text>
          </Pressable>
        </View>

        <View style={styles.welcome}>
          <Text style={styles.eyebrow}>YOUR CINEMA, YOUR WAY</Text>
          <Text style={styles.heading}>发现下一部</Text>
          <Text style={styles.heading}>值得观看的作品。</Text>
          <Text style={styles.description}>为每一次打开，留一点期待。</Text>
        </View>

        <Pressable style={styles.feature} onPress={openPlayer}>
          <View style={styles.featureTop}>
            <Text style={styles.featureBadge}>本周推荐</Text>
            <Text style={styles.featureIndex}>01 / FEATURED</Text>
          </View>
          <View style={styles.featureArtwork}>
            <Text style={styles.featureSymbol}>M</Text>
            <View style={styles.featureCircle} />
          </View>
          <View style={styles.featureBottom}>
            <View>
              <Text style={styles.featureTitle}>开启你的观影之旅</Text>
              <Text style={styles.featureSub}>点击进入播放器测试页面</Text>
            </View>
            <View style={styles.playButton}>
              <Text style={styles.playTriangle}>▶</Text>
            </View>
          </View>
        </Pressable>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>快速浏览</Text>
          <Text style={styles.sectionHint}>EXPLORE</Text>
        </View>
        <View style={styles.categoryRow}>
          {categories.map((item, index) => (
            <Pressable
              key={item}
              style={styles.categoryPill}
              onPress={() => router.push('/explore')}
            >
              <Text style={styles.categoryEmoji}>{['▣', '▤', '✦', '◈'][index]}</Text>
              <Text style={styles.categoryText}>{item}</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>为你精选</Text>
          <Text style={styles.sectionHint}>EDITOR&apos;S PICKS</Text>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.posterRow}>
          {picks.map((item) => (
            <PosterCard key={item.title} item={item} onPress={openPlayer} />
          ))}
        </ScrollView>

        <View style={styles.note}>
          <Text style={styles.noteTitle}>内容正在准备中</Text>
          <Text style={styles.noteText}>当前展示的是界面示例。完成影视源配置后，这里将显示实际影视数据。</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },
  content: { paddingHorizontal: 20, paddingBottom: 34 },
  topBar: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, marginBottom: 30 },
  brand: { color: C.text, fontSize: 25, fontWeight: '900', letterSpacing: 2 },
  brandDot: { color: C.accent },
  brandSub: { color: C.muted, fontSize: 9, letterSpacing: 2.5, marginTop: 2 },
  searchButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.panel, alignItems: 'center', justifyContent: 'center' },
  searchIcon: { color: C.text, fontSize: 29, marginTop: -5 },
  welcome: { marginBottom: 22 },
  eyebrow: { color: C.accent, fontSize: 10, fontWeight: '800', letterSpacing: 2, marginBottom: 12 },
  heading: { color: C.text, fontSize: 29, lineHeight: 37, fontWeight: '800', letterSpacing: 0.3 },
  description: { color: C.muted, fontSize: 13, marginTop: 12 },
  feature: { backgroundColor: '#202B39', borderRadius: 24, padding: 18, overflow: 'hidden', marginBottom: 30, minHeight: 235 },
  featureTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', zIndex: 2 },
  featureBadge: { color: '#161A20', backgroundColor: C.accent, paddingHorizontal: 11, paddingVertical: 6, borderRadius: 20, fontSize: 10, fontWeight: '800' },
  featureIndex: { color: '#AEB8C6', fontSize: 9, letterSpacing: 1.5 },
  featureArtwork: { height: 105, justifyContent: 'center', alignItems: 'center' },
  featureSymbol: { color: 'rgba(231,182,107,0.24)', fontSize: 116, fontWeight: '900', position: 'absolute', right: 20, top: -17 },
  featureCircle: { width: 82, height: 82, borderWidth: 1, borderColor: 'rgba(231,182,107,0.5)', borderRadius: 41, alignSelf: 'flex-start', marginLeft: 28 },
  featureBottom: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  featureTitle: { color: C.text, fontSize: 18, fontWeight: '800' },
  featureSub: { color: '#AAB4C2', fontSize: 11, marginTop: 6 },
  playButton: { width: 42, height: 42, borderRadius: 21, backgroundColor: C.accent, justifyContent: 'center', alignItems: 'center' },
  playTriangle: { color: '#17191D', fontSize: 14, marginLeft: 3 },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 15 },
  sectionTitle: { color: C.text, fontSize: 19, fontWeight: '800' },
  sectionHint: { color: C.muted, fontSize: 9, letterSpacing: 1.4 },
  categoryRow: { flexDirection: 'row', gap: 9, marginBottom: 30 },
  categoryPill: { flex: 1, backgroundColor: C.panel, borderRadius: 14, paddingVertical: 14, alignItems: 'center', gap: 7 },
  categoryEmoji: { color: C.accent, fontSize: 18 },
  categoryText: { color: C.text, fontSize: 11, fontWeight: '600' },
  posterRow: { gap: 13, paddingBottom: 8 },
  posterCard: { width: 142 },
  posterArt: { height: 174, borderRadius: 16, justifyContent: 'center', alignItems: 'center', overflow: 'hidden' },
  posterMark: { color: 'rgba(255,255,255,0.82)', fontSize: 74, fontWeight: '900' },
  posterShade: { position: 'absolute', bottom: 0, left: 0, right: 0, height: 42, backgroundColor: 'rgba(0,0,0,0.2)' },
  posterTag: { position: 'absolute', left: 10, bottom: 10, color: '#FFFFFF', fontSize: 8, letterSpacing: 1.4 },
  posterTitle: { color: C.text, fontSize: 14, fontWeight: '700', marginTop: 10 },
  posterSubtitle: { color: C.muted, fontSize: 10, marginTop: 4 },
  note: { borderTopWidth: 1, borderTopColor: C.line, marginTop: 24, paddingTop: 18 },
  noteTitle: { color: C.text, fontSize: 13, fontWeight: '700' },
  noteText: { color: C.muted, fontSize: 11, lineHeight: 18, marginTop: 6 },
});