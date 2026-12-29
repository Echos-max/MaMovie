import { Ionicons } from '@expo/vector-icons';
import { openBrowserAsync } from 'expo-web-browser';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { setTmdbToken, tmdbAccount } from '@/services/tmdb';

export default function TmdbSettings() {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof tmdbAccount>>>();
  const [expanded, setExpanded] = useState(false);
  const [token, setToken] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void tmdbAccount().then(value => { if (active) setStatus(value); });
    return () => { active = false; };
  }, []);

  async function save(value: string) {
    if (busy) return;
    setBusy(true);
    try {
      await setTmdbToken(value);
      setStatus(await tmdbAccount());
      setToken('');
      setExpanded(false);
    } catch (error) {
      Alert.alert('未能更新 TMDB 设置', error instanceof Error ? error.message : '请检查网络和令牌。');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.card}>
      <TouchableOpacity style={styles.row} disabled={busy} accessibilityRole="button"
        accessibilityState={{ expanded }} onPress={() => { setExpanded(!expanded); setToken(''); }}>
        <Ionicons name="film-outline" size={20} color="#4A90E2" />
        <Text style={styles.title}>TMDB 影视资料</Text>
        <Text style={styles.status}>{status === 'device' ? '已配置' : status === 'build' ? '自带令牌' : '未配置'}</Text>
        <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={18} color="#999" />
      </TouchableOpacity>
      {expanded && <View style={styles.body}>
        <Text style={styles.help}>配置后，打开详情页时会用片名、别名和年份向 TMDB 查询海报、演职员及分集简介。令牌仅保存在本机安全存储中。留空时仍可使用片源自带的资料。</Text>
        <TouchableOpacity onPress={() => void openBrowserAsync('https://www.themoviedb.org/settings/api').catch(() => Alert.alert('暂时无法打开 TMDB'))}>
          <Text style={styles.link}>前往 TMDB 获取 API 读取访问令牌 ↗</Text>
        </TouchableOpacity>
        <TextInput style={styles.input} value={token} onChangeText={setToken} editable={!busy}
          maxLength={2056} autoCapitalize="none" autoCorrect={false} autoComplete="off" secureTextEntry
          accessibilityLabel="TMDB 读取令牌" placeholder={status === 'device' ? '输入新令牌以替换' : 'API Read Access Token'}
          placeholderTextColor="#888" />
        <View style={styles.actions}>
          {status === 'device' && <TouchableOpacity disabled={busy} onPress={() => void save('')}>
            <Text style={styles.remove}>清除本机令牌</Text>
          </TouchableOpacity>}
          <TouchableOpacity style={[styles.save, !token.trim() && styles.disabled]}
            onPress={() => void save(token.trim())} disabled={busy || !token.trim()}>
            {busy ? <ActivityIndicator size="small" color="#fff" /> : <Text style={styles.saveLabel}>验证并保存</Text>}
          </TouchableOpacity>
        </View>
        <Text style={styles.credit}>This product uses the TMDB API but is not endorsed or certified by TMDB.</Text>
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: 'white', borderRadius: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 54, paddingHorizontal: 16 },
  title: { flex: 1, fontSize: 16, color: '#222' },
  status: { fontSize: 14, color: '#777' },
  body: { paddingHorizontal: 16, paddingBottom: 16, gap: 12 },
  help: { color: '#555', fontSize: 13, lineHeight: 20 },
  credit: { color: '#737373', fontSize: 11, lineHeight: 15 },
  link: { color: '#2572C6', fontSize: 14, fontWeight: '500' },
  input: { borderRadius: 10, paddingHorizontal: 12, height: 44, backgroundColor: '#F2F4F7', color: '#222' },
  actions: { flexDirection: 'row', justifyContent: 'flex-end', gap: 16, alignItems: 'center' },
  remove: { color: '#CD382B', fontSize: 14 },
  save: { backgroundColor: '#2572C6', paddingHorizontal: 20, minHeight: 42, justifyContent: 'center', borderRadius: 22 },
  disabled: { opacity: 0.45 },
  saveLabel: { color: '#fff', fontWeight: '600' },
});
