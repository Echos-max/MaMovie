import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const categories = [
  { title: '电影', subtitle: 'FEATURE FILMS', icon: '▣', color: '#344B63', count: '电影内容' },
  { title: '电视剧', subtitle: 'TV SERIES', icon: '▤', color: '#59445B', count: '剧集内容' },
  { title: '动漫', subtitle: 'ANIMATION', icon: '✦', color: '#36584F', count: '动画内容' },
  { title: '综艺', subtitle: 'VARIETY', icon: '◈', color: '#66503A', count: '综艺内容' },
  { title: '纪录片', subtitle: 'DOCUMENTARY', icon: '◎', color: '#40505C', count: '纪录片内容' },
  { title: '短片', subtitle: 'SHORT FILMS', icon: '▷', color: '#584C3C', count: '短片内容' },
];

export default function ExploreScreen() {
  const router = useRouter();

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>DISCOVER</Text>
        <Text style={styles.title}>影视分类</Text>
        <Text style={styles.subtitle}>按你的兴趣，找到想看的内容。</Text>

        <View style={styles.grid}>
          {categories.map((item) => (
            <Pressable
              key={item.title}
              style={[styles.card, { backgroundColor: item.color }]}
              onPress={() => router.push('/search')}
            >
              <Text style={styles.icon}>{item.icon}</Text>
              <View>
                <Text style={styles.cardTitle}>{item.title}</Text>
                <Text style={styles.cardSubtitle}>{item.subtitle}</Text>
              </View>
              <Text style={styles.arrow}>↗</Text>
            </Pressable>
          ))}
        </View>

        <View style={styles.info}>
          <Text style={styles.infoTitle}>分类内容待接入</Text>
          <Text style={styles.infoText}>连接影视数据源后，这里会展示对应分类的影片列表和筛选结果。</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#090B10' },
  content: { padding: 20, paddingBottom: 40 },
  eyebrow: { color: '#E7B66B', fontSize: 10, letterSpacing: 2, fontWeight: '800', marginTop: 12 },
  title: { color: '#F5F7FA', fontSize: 30, fontWeight: '900', marginTop: 10 },
  subtitle: { color: '#8E98A8', fontSize: 13, marginTop: 8, marginBottom: 26 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  card: { width: '48%', minHeight: 154, borderRadius: 20, padding: 16, justifyContent: 'space-between' },
  icon: { color: 'rgba(255,255,255,0.8)', fontSize: 34, fontWeight: '800' },
  cardTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800' },
  cardSubtitle: { color: 'rgba(255,255,255,0.65)', fontSize: 8, letterSpacing: 1.3, marginTop: 4 },
  arrow: { color: 'rgba(255,255,255,0.7)', fontSize: 18, position: 'absolute', right: 16, top: 16 },
  info: { marginTop: 28, borderTopWidth: 1, borderTopColor: '#252D39', paddingTop: 20 },
  infoTitle: { color: '#F5F7FA', fontSize: 14, fontWeight: '700' },
  infoText: { color: '#8E98A8', fontSize: 12, lineHeight: 19, marginTop: 7 },
});