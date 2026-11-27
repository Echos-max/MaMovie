import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

const hotWords = ['热门电影', '高分剧集', '科幻', '悬疑', '动画'];

export default function SearchScreen() {
  const [keyword, setKeyword] = useState('');

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>SEARCH</Text>
        <Text style={styles.title}>搜索影视</Text>
        <Text style={styles.subtitle}>输入片名，寻找你想看的作品。</Text>

        <View style={styles.searchBox}>
          <Text style={styles.searchIcon}>⌕</Text>
          <TextInput
            value={keyword}
            onChangeText={setKeyword}
            placeholder="搜索电影、电视剧、动漫..."
            placeholderTextColor="#737E8E"
            style={styles.input}
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
          {keyword.length > 0 ? (
            <Pressable onPress={() => setKeyword('')}>
              <Text style={styles.clear}>清除</Text>
            </Pressable>
          ) : null}
        </View>

        <Text style={styles.sectionTitle}>大家都在搜</Text>
        <View style={styles.tags}>
          {hotWords.map((word, index) => (
            <Pressable key={word} style={styles.tag} onPress={() => setKeyword(word)}>
              <Text style={styles.tagNumber}>0{index + 1}</Text>
              <Text style={styles.tagText}>{word}</Text>
            </Pressable>
          ))}
        </View>

        {keyword.length > 0 ? (
          <View style={styles.result}>
            <Text style={styles.resultTitle}>搜索准备就绪</Text>
            <Text style={styles.resultText}>当前已输入“{keyword}”。接入影视源搜索接口后，将在这里显示匹配结果。</Text>
          </View>
        ) : (
          <View style={styles.empty}>
            <Text style={styles.emptyIcon}>⌕</Text>
            <Text style={styles.emptyTitle}>开始探索片库</Text>
            <Text style={styles.emptyText}>搜索结果将在这里呈现</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#090B10' },
  content: { padding: 20, paddingBottom: 40 },
  eyebrow: { color: '#E7B66B', fontSize: 10, letterSpacing: 2, fontWeight: '800', marginTop: 12 },
  title: { color: '#F5F7FA', fontSize: 30, fontWeight: '900', marginTop: 10 },
  subtitle: { color: '#8E98A8', fontSize: 13, marginTop: 8, marginBottom: 25 },
  searchBox: { height: 54, borderRadius: 16, backgroundColor: '#171D27', borderWidth: 1, borderColor: '#293241', flexDirection: 'row', alignItems: 'center', paddingHorizontal: 15 },
  searchIcon: { color: '#E7B66B', fontSize: 25, marginRight: 10 },
  input: { flex: 1, color: '#F5F7FA', fontSize: 13, paddingVertical: 0 },
  clear: { color: '#E7B66B', fontSize: 12, paddingLeft: 8 },
  sectionTitle: { color: '#F5F7FA', fontSize: 17, fontWeight: '800', marginTop: 32, marginBottom: 15 },
  tags: { gap: 10 },
  tag: { flexDirection: 'row', alignItems: 'center', paddingVertical: 13, borderBottomWidth: 1, borderBottomColor: '#202733' },
  tagNumber: { color: '#687486', fontSize: 10, width: 34 },
  tagText: { color: '#DCE2EA', fontSize: 13, fontWeight: '600' },
  empty: { alignItems: 'center', paddingTop: 70 },
  emptyIcon: { color: '#394555', fontSize: 58 },
  emptyTitle: { color: '#DCE2EA', fontSize: 15, fontWeight: '700', marginTop: 12 },
  emptyText: { color: '#737E8E', fontSize: 11, marginTop: 7 },
  result: { backgroundColor: '#171D27', borderRadius: 16, padding: 16, marginTop: 28 },
  resultTitle: { color: '#F5F7FA', fontSize: 14, fontWeight: '700' },
  resultText: { color: '#8E98A8', fontSize: 12, lineHeight: 19, marginTop: 8 },
});