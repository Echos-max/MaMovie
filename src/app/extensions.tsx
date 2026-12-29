import { useEffect, useRef, useState, type ComponentRef } from 'react';
import {
  ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import {
  fetchAdapterPack, installAdapterPack, listAdapterPacks, matchAdapterRule,
  parseAdapterPack, updateAdapterPack, type AdapterPack,
} from '@/services/adapter-packs';
import {
  checkGateway, disconnectGateway, gatewaySettings, loadGatewaySettings,
} from '@/services/spider-gateway';
import { pickSubscriptionFile } from '@/services/subscription-file-picker';
import { decodeUtf8Bytes } from '@/services/subscription-parser';
import { listMovieSources } from '@/services/subscriptions';
import { asCspSource } from '@/services/source-adapters/csp-jvm-plugins';
import type { MovieSourceRecord } from '@/types/subscription';

type ActionProps = { label: string; onPress: () => void; disabled?: boolean; danger?: boolean; solid?: boolean };
function Action({ label, onPress, disabled, danger, solid }: ActionProps) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} disabled={disabled}
      style={({ pressed }) => [styles.button, solid && styles.solid, (disabled || pressed) && styles.muted]}>
      <Text style={[styles.action, solid && styles.white, danger && styles.danger]}>{label}</Text>
    </Pressable>
  );
}

function PackInfo({ pack, sources }: { pack: AdapterPack; sources: MovieSourceRecord[] }) {
  const matched = sources.filter(source => matchAdapterRule(pack, source));
  const kinds = [...new Set(pack.rules.map(rule => rule.kind === 'javascript' ? 'JS' : rule.kind.toUpperCase()))];
  const domains = [...new Set(pack.rules.map(rule => new URL(rule.scriptUrl).hostname)
    .filter(host => host !== 'local-spider.invalid'))];
  return (
    <View style={styles.group}>
      <Text style={styles.name}>{pack.name} · {pack.version}</Text>
      <Text style={styles.detail}>{[pack.author, kinds.join(' / '), pack.rules.length + ' 条规则'].filter(Boolean).join('   ·   ')}</Text>
      {pack.description ? <Text style={styles.detail} numberOfLines={4}>{pack.description}</Text> : null}
      <Text style={styles.detail}>{domains.length ? '入口域名　' + domains.join('、') : '内嵌规则或脚本'}</Text>
      <Text style={styles.match}>匹配 {matched.length} 个片源{matched.length ? '　' + matched.slice(0, 5).map(s => s.name).join('、') : ''}{matched.length > 5 ? '…' : ''}</Text>
    </View>
  );
}

export default function ExtensionsScreen() {
  const router = useRouter();
  const [packs, setPacks] = useState<AdapterPack[]>([]);
  const [sources, setSources] = useState<MovieSourceRecord[]>([]);
  const [preview, setPreview] = useState<AdapterPack>();
  const [packUrl, setPackUrl] = useState('');
  const [settings, setSettings] = useState(gatewaySettings);
  const [address, setAddress] = useState(settings.baseUrl);
  const [token, setToken] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const running = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  useEffect(() => {
    let live = true;
    Promise.all([listAdapterPacks(), listMovieSources(), loadGatewaySettings()]).then(([list, records, gateway]) => {
      if (!live) return;
      setPacks(list);
      setSources(records.map(record => asCspSource(record)));
      setSettings(gateway);
      setAddress(gateway.baseUrl);
    }).catch(() => { if (live) setError('读取扩展设置失败，请返回后重试。'); })
      .finally(() => { if (live) setBusy(false); });
    return () => { live = false; };
  }, []);

  async function run(task: () => Promise<string | void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setStatus('');
    setError('');
    try {
      setStatus((await task()) || '');
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败，请重试。');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function inspect(local: boolean, installed?: AdapterPack) {
    void run(async () => {
      setPreview(undefined);
      let parsed: AdapterPack;
      if (local) {
        const file = await pickSubscriptionFile();
        if (!file) return;
        let value: unknown;
        try { value = JSON.parse(decodeUtf8Bytes(file.bytes).replace(/^\uFEFF/, '')); }
        catch { throw new Error('请选择有效的 JSON 扩展包。'); }
        parsed = parseAdapterPack(value);
      } else {
        parsed = await fetchAdapterPack(installed?.sourceUrl || packUrl);
        if (installed && installed.id !== parsed.id) throw new Error('更新地址返回了另一个扩展包，已保留原版本。');
      }
      setPreview(parsed);
      scroll.current?.scrollTo({ y: 0 });
    });
  }

  function change(pack: AdapterPack, action: Parameters<typeof updateAdapterPack>[1]) {
    const apply = () => void run(async () => {
      setPacks(await updateAdapterPack(pack.id, action));
      return '扩展列表已更新。重新打开片源后生效。';
    });
    if (action !== 'remove') return apply();
    Alert.alert('移除「' + pack.name + '」', '同时移除本机保存的入口脚本。原订阅会保留。', [
      { text: '取消', style: 'cancel' }, { text: '移除', style: 'destructive', onPress: apply },
    ]);
  }

  function probe(enable: boolean) {
    void run(async () => {
      const result = await checkGateway(address, token, enable);
      if (enable) {
        const state = gatewaySettings();
        setSettings(state);
        setAddress(state.baseUrl);
        setToken('');
      }
      return [enable ? '已启用' : '连接成功', result.deviceName, result.engine, result.elapsed + ' ms',
        result.supportsNativeSo ? '支持 Android 原生库' : '未声明原生库支持'].filter(Boolean).join(' · ');
    });
  }

  function disconnect(forget: boolean) {
    void run(async () => {
      const state = await disconnectGateway(forget);
      setSettings(state);
      setAddress(state.baseUrl);
      setToken('');
      return forget ? '已移除网关和令牌。' : '已停用网关。';
    });
  }

  const previous = preview && packs.find(pack => pack.id === preview.id);
  return (
    <SafeAreaView style={styles.screen}>
      <View style={styles.bar}>
        <Action label="返回" onPress={() => router.back()} />
        <Text style={styles.title}>适配器扩展包与网关</Text>
        {busy ? <ActivityIndicator /> : null}
      </View>
      {error || status ? <Text accessibilityLiveRegion="polite" style={[styles.notice, error ? styles.danger : styles.match]}>{error || status}</Text> : null}
      <ScrollView ref={scroll} contentContainerStyle={styles.content} automaticallyAdjustKeyboardInsets keyboardShouldPersistTaps="handled">
        <Text style={styles.section}>导入扩展包</Text>
        <View style={styles.card}>
          <Text style={styles.detail}>为不同订阅匹配 JS、Python、Drpy、网页规则或 JSON、XML、T4 接口。</Text>
          <TextInput value={packUrl} onChangeText={value => { setPackUrl(value); setPreview(undefined); }}
            autoCapitalize="none" keyboardType="url" autoCorrect={false} editable={!busy}
            style={styles.input} placeholder="https://example.com/adapters.json" placeholderTextColor="#7C8DA9" accessibilityLabel="扩展包地址" />
          <View style={styles.actions}>
            <Action label="预览地址" disabled={busy || !packUrl.trim()} onPress={() => inspect(false)} solid />
            <Action label="选择 JSON 文件" disabled={busy} onPress={() => inspect(true)} />
          </View>
          {preview ? (
            <View style={styles.preview}>
              <PackInfo pack={preview} sources={sources} />
              {previous ? <Text style={styles.warning}>将替换「{previous.name}」{previous.version}，保留优先级和启停状态。</Text> : null}
              <Text style={styles.warning}>脚本可访问网络并读取匹配片源的 ext 参数。请确认信任作者和入口域名。</Text>
              <View style={styles.actions}>
                <Action solid label={previous ? '信任并更新' : '信任并安装'} disabled={busy} onPress={() => void run(async () => {
                  setPacks(await installAdapterPack(preview));
                  setPreview(undefined);
                  setPackUrl('');
                  return '扩展包已保存。重新打开片源后生效。';
                })} />
                <Action label="取消" disabled={busy} onPress={() => setPreview(undefined)} />
              </View>
            </View>
          ) : null}
        </View>
        <Text style={styles.section}>已安装 · {packs.length}</Text>
        <Text style={styles.detail}>单源脚本优先。多个包匹配时，使用排在最前面的已启用扩展包。匹配数不代表已验证播放。</Text>
        {packs.map((pack, i) => (
          <View style={styles.card} key={pack.id}>
            <Text style={pack.enabled ? styles.match : styles.detail}>{pack.enabled ? '已启用' : '已停用'} · {new Date(pack.updatedAt).toLocaleDateString()}</Text>
            <PackInfo pack={pack} sources={sources} />
            <View style={styles.actions}>
              <Action label={pack.enabled ? '停用' : '启用'} disabled={busy} onPress={() => change(pack, pack.enabled ? 'disable' : 'enable')} />
              {i > 0 && <Action label="置顶" disabled={busy} onPress={() => change(pack, 'first')} />}
              {!!pack.sourceUrl && <Action label="检查更新" disabled={busy} onPress={() => inspect(false, pack)} />}
              <Action label="移除" disabled={busy} danger onPress={() => change(pack, 'remove')} />
            </View>
          </View>
        ))}
        <Text style={styles.section}>Spider 网关</Text>
        <View style={styles.card}>
          <Text style={settings.enabled ? styles.match : styles.detail}>{settings.enabled ? '已启用 · ' + settings.deviceName : '未启用'}</Text>
          <Text style={styles.detail}>仅连接你信任的 marco-spider-gateway-v1 服务。启用后，本机无法处理的 CSP 请求会把片源配置、搜索词或选集信息发给该服务。测试连接只检查服务状态。</Text>
          <TextInput value={address} onChangeText={value => { setAddress(value); setToken(''); }}
            style={styles.input} autoCorrect={false} autoCapitalize="none" keyboardType="url"
            placeholder="https://gateway.example.com" placeholderTextColor="#7C8DA9" editable={!busy} accessibilityLabel="网关地址" />
          <TextInput value={token} onChangeText={setToken} secureTextEntry autoComplete="off"
            style={styles.input} autoCorrect={false} autoCapitalize="none" editable={!busy}
            placeholder={settings.hasToken && address === settings.baseUrl ? '已保存令牌，留空沿用' : '访问令牌（可选）'}
            placeholderTextColor="#7C8DA9" accessibilityLabel="网关访问令牌" />
          {/^http:\/\//i.test(address.trim()) && <Text style={styles.warning}>HTTP 会明文传输令牌和请求内容。仅限可信局域网，建议使用 HTTPS。</Text>}
          <View style={styles.actions}>
            <Action label="测试连接" disabled={busy || !address.trim()} onPress={() => probe(false)} />
            <Action solid label="验证并启用" disabled={busy || !address.trim()} onPress={() => probe(true)} />
            {settings.enabled && <Action label="停用" disabled={busy} onPress={() => disconnect(false)} />}
            {!!settings.baseUrl && <Action label="忘记网关" danger disabled={busy} onPress={() => Alert.alert('忘记网关', '同时清除本机保存的令牌。', [
              { text: '取消', style: 'cancel' }, { text: '清除', style: 'destructive', onPress: () => disconnect(true) },
            ])} />}
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: '#090B10' },
  bar: { paddingHorizontal: 16, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 14 },
  title: { color: '#F6F8FF', fontSize: 18, fontWeight: '700', flex: 1 },
  content: { paddingHorizontal: 16, paddingBottom: 48, gap: 12, width: '100%', maxWidth: 760, alignSelf: 'center' },
  notice: { paddingHorizontal: 20, paddingVertical: 8, fontSize: 14, lineHeight: 21 },
  section: { fontSize: 18, color: '#F6F8FF', fontWeight: '700', marginTop: 12 },
  card: { backgroundColor: '#141A25', borderRadius: 18, padding: 16, gap: 13 },
  group: { gap: 6 },
  preview: { borderTopColor: '#303A4B', borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 14, gap: 12 },
  input: { borderRadius: 12, paddingHorizontal: 14, paddingVertical: 11, color: '#F7F9FC', backgroundColor: '#0A101A', fontSize: 15, minHeight: 46 },
  actions: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  button: { backgroundColor: '#222D41', paddingHorizontal: 14, minHeight: 44, borderRadius: 12, justifyContent: 'center' },
  action: { color: '#A4CBFF', fontWeight: '600', fontSize: 14 },
  solid: { backgroundColor: '#2562B7' }, white: { color: '#FFF' },
  name: { fontSize: 17, fontWeight: '600', color: '#F6F8FF' },
  detail: { fontSize: 14, color: '#B0BDD2', lineHeight: 21 },
  match: { fontSize: 14, lineHeight: 21, color: '#7BDFBA' },
  warning: { fontSize: 14, lineHeight: 21, color: '#E8C28D' },
  danger: { color: '#FF9C9C' }, muted: { opacity: 0.47 },
});
