import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const rows = [
  { icon: '◷', title: '观看历史', detail: '查看最近播放记录' },
  { icon: '▤', title: '播放设置', detail: '调整默认播放体验' },
  { icon: '⇄', title: '影视源管理', detail: '管理和配置内容来源' },
  { icon: '⚙', title: '应用设置', detail: '外观与应用偏好' },
  { icon: '?', title: '关于 Marco Movie', detail: '版本信息与项目说明' },
];

export default function ProfileScreen() {
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>PERSONAL SPACE</Text>
        <Text style={styles.title}>我的</Text>

        <View style={styles.account}>
          <View style={styles.avatar}><Text style={styles.avatarText}>M</Text></View>
          <View style={styles.accountText}>
            <Text style={styles.accountTitle}>观影空间</Text>
            <Text style={styles.accountSubtitle}>管理你的播放与应用偏好</Text>
          </View>
          <Text style={styles.accountArrow}>›</Text>
        </View>

        <View style={styles.stats}>
          <View style={styles.stat}>
            <Text style={styles.statValue}>—</Text>
            <Text style={styles.statLabel}>观看影片</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>—</Text>
            <Text style={styles.statLabel}>观看时长</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.stat}>
            <Text style={styles.statValue}>—</Text>
            <Text style={styles.statLabel}>播放记录</Text>
          </View>
        </View>

        <Text style={styles.sectionTitle}>功能与设置</Text>
        <View style={styles.menu}>
          {rows.map((row, index) => (
            <Pressable key={row.title} style={[styles.menuRow, index === rows.length - 1 && styles.lastRow]}>
              <View style={styles.menuIcon}><Text style={styles.menuIconText}>{row.icon}</Text></View>
              <View style={styles.menuCopy}>
                <Text style={styles.menuTitle}>{row.title}</Text>
                <Text style={styles.menuDetail}>{row.detail}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
          ))}
        </View>

        <Text style={styles.footer}>MARCO MOVIE</Text>
        <Text style={styles.footerSub}>A PERSONAL CINEMA EXPERIENCE</Text>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#090B10' },
  content: { padding: 20, paddingBottom: 40 },
  eyebrow: { color: '#E7B66B', fontSize: 10, letterSpacing: 2, fontWeight: '800', marginTop: 12 },
  title: { color: '#F5F7FA', fontSize: 30, fontWeight: '900', marginTop: 10, marginBottom: 24 },
  account: { backgroundColor: '#171F2B', borderRadius: 20, padding: 17, flexDirection: 'row', alignItems: 'center' },
  avatar: { width: 52, height: 52, borderRadius: 17, backgroundColor: '#C69A5A', alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#15181D', fontSize: 25, fontWeight: '900' },
  accountText: { flex: 1, marginLeft: 13 },
  accountTitle: { color: '#F5F7FA', fontSize: 16, fontWeight: '800' },
  accountSubtitle: { color: '#8E98A8', fontSize: 11, marginTop: 5 },
  accountArrow: { color: '#8E98A8', fontSize: 25 },
  stats: { flexDirection: 'row', backgroundColor: '#121720', borderRadius: 17, paddingVertical: 19, marginTop: 13, alignItems: 'center' },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { color: '#E7B66B', fontSize: 20, fontWeight: '800' },
  statLabel: { color: '#8E98A8', fontSize: 10, marginTop: 6 },
  statDivider: { width: 1, height: 28, backgroundColor: '#293241' },
  sectionTitle: { color: '#F5F7FA', fontSize: 17, fontWeight: '800', marginTop: 30, marginBottom: 14 },
  menu: { backgroundColor: '#141923', borderRadius: 18, paddingHorizontal: 14 },
  menuRow: { minHeight: 72, flexDirection: 'row', alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#252D39' },
  lastRow: { borderBottomWidth: 0 },
  menuIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: '#222C3A', alignItems: 'center', justifyContent: 'center' },
  menuIconText: { color: '#E7B66B', fontSize: 18, fontWeight: '700' },
  menuCopy: { flex: 1, marginLeft: 12 },
  menuTitle: { color: '#E8ECF2', fontSize: 13, fontWeight: '700' },
  menuDetail: { color: '#7F8A9B', fontSize: 10, marginTop: 4 },
  chevron: { color: '#657184', fontSize: 24, paddingHorizontal: 5 },
  footer: { color: '#657184', fontSize: 10, fontWeight: '900', letterSpacing: 3, textAlign: 'center', marginTop: 35 },
  footerSub: { color: '#465160', fontSize: 8, letterSpacing: 1.5, textAlign: 'center', marginTop: 6 },
});