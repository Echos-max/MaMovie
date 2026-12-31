import { ui } from '@/constants/interface';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    FlatList,
    TextInput,
    Switch,
    StyleSheet,
    Text,
    TouchableOpacity,
    View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { canCheckSource, checkSource, type SourceCheckResult } from '../services/source-check';
import { readSourceVerifications, saveSourceVerification, type SourceVerification } from '../services/source-verification';
import type { MovieItem } from '../types/source-adapter';
import type { MovieSourceRuntimeEntry } from '../services/source-library';
import { listMovieSourceRuntimeInfo } from '../services/source-library';
import { listSubscriptions, setMovieSourceEnabled } from '../services/subscriptions';
import type { MovieSourceRecord } from '../types/subscription';
import ScriptExtensionEditor from '../components/advanced-script-extension-editor';
import { CspPluginEditor } from '../components/csp-plugin-editor';
import { pluginState } from '../services/source-adapters/csp-jvm-plugins';
import { getSourceRuntimeInfo } from '../services/source-capabilities';
import { effectiveScriptSource, readScriptOverride } from '../services/script-extension-config';

const CAPABILITY_LABELS = [
    ['catalog', '目录'],
    ['search', '搜索'],
    ['detail', '详情'],
    ['playback', '播放'],
] as const;

function statusLabel(status: string): string {
    switch (status) {
        case 'supported': return '支持';
        case 'pending': return '待接入';
        default: return '不支持';
    }
}

function statusColor(status: string) {
    switch (status) {
        case 'supported': return ui.success;
        case 'pending': return ui.warning;
        default: return ui.danger;
    }
}

function adapterLabel(adapterId: string): string {
    switch (adapterId) {
        case 'tvbox-http': return 'TVBox HTTP API';
        case 'media-playlist': return 'M3U / TXT / 视频 RSS';
        case 'telegram': return 'Telegram 公开频道';
        case 'javascript': return 'JavaScript Spider / QuickJS';
        case 'catpaw': return 'CatPawOpen / Node';
        case 'drpy': return 'Drpy 规则子集 / QuickJS（基础兼容）';
        case 'python': return 'Python Spider / CPython';
        case 'cjys': return '初见影视专用适配器';
        case 'csp': return 'CSP Spider';
        case 'java-plugin': return 'Java JAR/DEX';
        case 'external-code': return '旧版外部代码';
        default: return '未知类型';
    }
}

export default function SourceDiagnosticsScreen() {
    const params = useLocalSearchParams<{ subscriptionId?: string }>();
    const requestedSubscription = Number(params.subscriptionId);
    const subscriptionId = Number.isSafeInteger(requestedSubscription) && requestedSubscription > 0
        ? requestedSubscription : undefined;
    return <SourceDiagnostics key={subscriptionId ?? 'all'} subscriptionId={subscriptionId} />;
}

function SourceDiagnostics({ subscriptionId }: { subscriptionId?: number }) {
    const [entries, setEntries] = useState<MovieSourceRuntimeEntry[]>([]);
    const [subscriptionNames, setSubscriptionNames] = useState<Map<number, string>>(new Map());
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [updating, setUpdating] = useState<number | null>(null);
    const [editing, setEditing] = useState<MovieSourceRecord | null>(null);
    const [plugin, setPlugin] = useState<MovieSourceRecord | null>(null);
    const router = useRouter();
    const [term, setTerm] = useState('');
    const [mode, setMode] = useState<'all' | 'supported' | 'pending' | 'media' | 'web' | 'incomplete'>('all');
    const [checks, setChecks] = useState<Record<number, SourceVerification>>({});
    const [running, setRunning] = useState<{ index: number; total: number; name: string } | null>(null);
    const generation = useRef(0);

    function cancelChecks() {
        generation.current += 1;
        setRunning(null);
        setChecks(previous => Object.fromEntries(Object.entries(previous).filter(([, v]) => v.status !== 'checking')));
    }

    async function runChecks(rows: MovieSourceRuntimeEntry[]) {
        const id = ++generation.current;
        const active = () => generation.current === id;
        try {
            for (const [index, entry] of rows.entries()) {
                if (!active()) break;
                setRunning({ index: index + 1, total: rows.length, name: entry.source.name });
                const report = (result: SourceCheckResult) => {
                    if (active()) setChecks(previous => ({ ...previous, [entry.source.id]: result }));
                };
                const result = await checkSource(entry, { active, report });
                if (!active()) break;
                const checkedAt = new Date().toISOString();
                setChecks(previous => ({ ...previous, [entry.source.id]: { ...result, checkedAt } }));
                void saveSourceVerification(entry, result, checkedAt).catch(() => {});
            }
        } finally {
            if (active()) setRunning(null);
        }
    }

    function askToCheck(rows: MovieSourceRuntimeEntry[]) {
        if (!rows.length || running) return;
        const title = rows.length > 1 ? `检测筛选出的 ${rows.length} 个片源` : '检测「' + rows[0].source.name + '」';
        Alert.alert(title, '会依次请求分类、列表、样本详情、分集地址和搜索。涉及脚本、插件或网关时会调用对应扩展，请只检测你信任的片源。检测期间不会播放视频。', [
            { text: '取消', style: 'cancel' }, { text: '开始检测', onPress: () => void runChecks(rows) },
        ]);
    }

    function openSample(item: MovieItem) {
        cancelChecks();
        router.push({ pathname: '/detail', params: {
            sourceId: String(item.sourceId), movieId: item.id, title: item.title, year: item.year || '',
            aliases: JSON.stringify(item.aliases || []), posterUrl: item.posterUrl || '',
            remarks: item.remarks || '', detailUrl: item.detailUrl || '',
        } });
    }

    const refreshPlugins = () => {
        setChecks({});
        setEntries(current => current.map(entry => {
            const runtime = getSourceRuntimeInfo(entry.source);
            return { ...entry, runtime, capabilities: runtime.capabilities };
        }));
        setPlugin(null);
    };

    const saveExtension = (source: MovieSourceRecord) => {
        const runtime = getSourceRuntimeInfo(source);
        setEntries(current => current.map(entry => entry.source.id === source.id
            ? { ...entry, source, runtime, capabilities: runtime.capabilities }
            : entry));
        resetResult(source.id);
        setEditing(null);
    };

    const toggleSource = async (id: number, enabled: boolean) => {
        if (updating !== null) return;
        setUpdating(id);
        try {
            await setMovieSourceEnabled(id, enabled);
            resetResult(id);
            setEntries(current => current.map(entry => entry.source.id === id
                ? { ...entry, source: { ...entry.source, enabled: enabled ? 1 : 0 } }
                : entry));
        } catch (err) {
            Alert.alert('修改失败', err instanceof Error ? err.message : '无法修改影视源状态。');
        } finally {
            setUpdating(null);
        }
    };

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                const [runtimeEntries, subscriptions] = await Promise.all([
                    listMovieSourceRuntimeInfo(subscriptionId, {
                        includeDisabledSubscriptions: true,
                        includeDisabledSources: true,
                    }),
                    listSubscriptions(),
                ]);
                const recent = await readSourceVerifications(runtimeEntries).catch(() => ({}));

                if (cancelled) return;
                setEntries(runtimeEntries);
                const names = new Map<number, string>();
                for (const item of subscriptions) names.set(item.id, item.name);
                setSubscriptionNames(names);
                setChecks(recent);
            } catch (err) {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        void load();
        return () => { cancelled = true; generation.current += 1; };
    }, [subscriptionId]);

    const supportedCount = entries.filter((entry) =>
        entry.capabilities.catalog.status === 'supported',
    ).length;
    const pendingCount = entries.filter((entry) =>
        entry.capabilities.catalog.status === 'pending',
    ).length;
    const unsupportedCount = entries.length - supportedCount - pendingCount;

    const visible = useMemo(() => {
        const query = term.trim().toLowerCase();
        return entries.filter(entry => {
            const { source } = entry;
            if (query && ![source.name, source.site_key, source.api, subscriptionNames.get(source.subscription_id)]
                .some(value => value?.toLowerCase().includes(query))) return false;
            if (mode === 'supported') return entry.capabilities.catalog.status === 'supported';
            if (mode === 'pending') return entry.capabilities.catalog.status !== 'supported';
            return mode === 'all' || checks[source.id]?.status === mode;
        });
    }, [entries, term, mode, subscriptionNames, checks]);
    const checkable = visible.filter(canCheckSource);
    const mediaCount = Object.values(checks).filter(v => v.status === 'media').length;
    const webCount = Object.values(checks).filter(v => v.status === 'web').length;
    const resetResult = (id: number) => {
        setChecks(previous => {
            const next = { ...previous };
            delete next[id];
            return next;
        });
    };

    return (
        <SafeAreaView style={styles.container} edges={['left', 'right', 'bottom']}>
            {loading ? (
                <View style={styles.center}>
                    <ActivityIndicator size="large" color={ui.text} />
                    <Text style={styles.text}>正在读取本地影视源...</Text>
                </View>
            ) : error ? (
                <Text style={styles.error}>读取失败：{error}</Text>
            ) : entries.length === 0 ? (
                <Text style={styles.text}>目前没有已导入的影视源。</Text>
            ) : (
                <>
                    <TextInput accessibilityLabel="筛选片源" style={styles.search} value={term}
                        onChangeText={setTerm} placeholder="搜索片源、站点标识或订阅名称" autoCapitalize="none"
                        autoCorrect={false} placeholderTextColor={ui.secondary} clearButtonMode="while-editing" />
                    <View style={styles.filters}>
                        {([['all', '全部 ' + entries.length], ['supported', '已适配 ' + supportedCount], ['pending', '待接入 ' + (pendingCount + unsupportedCount)],
                            ['media', '媒体 ' + mediaCount], ['web', '网页 ' + webCount], ['incomplete', '未完成']] as const)
                            .map(([key, label]) => (
                                <TouchableOpacity key={key} accessibilityRole="button" accessibilityState={{selected: mode === key}}
                                    onPress={() => setMode(key)} style={[styles.chip, mode === key && styles.selectedChip]}>
                                    <Text style={[styles.chipText, mode === key && styles.selectedText]}>{label}</Text>
                                </TouchableOpacity>
                            ))}
                    </View>
                    <View style={styles.batch}>
                        <Text style={styles.runInfo} numberOfLines={1}>{running
                            ? `${running.index}/${running.total}　${running.name}`
                            : `当前 ${visible.length} 个 · 可检测 ${checkable.length} 个`}</Text>
                        <TouchableOpacity disabled={(!running && !checkable.length) || updating !== null}
                            style={styles.batchAction} onPress={() => running ? cancelChecks() : askToCheck(checkable)}>
                            <Text style={[styles.link, !running && !checkable.length && styles.muted]}>{running ? '停止检测' : '检测当前列表'}</Text>
                        </TouchableOpacity>
                    </View>
                    <FlatList data={visible} keyExtractor={entry => String(entry.source.id)}
                        initialNumToRender={3} windowSize={5} maxToRenderPerBatch={4}
                        keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled"
                        contentContainerStyle={styles.content} style={styles.list}
                        ListEmptyComponent={<Text style={styles.text}>当前筛选下没有片源，请调整筛选或先检测片源。</Text>}
                        ListHeaderComponent={<Text style={styles.description}>
                            {subscriptionId ? `${subscriptionNames.get(subscriptionId) ?? '此订阅'} · ` : ''}
                            每个片源检查一条样本。媒体地址已解析的样本仍需试播。
                        </Text>}
                        renderItem={({ item: entry }) => {
                        const source = entry.source;
                        const outcome = checks[source.id];
                        const runtime = entry.runtime;
                        const override = readScriptOverride(source);
                        const pack = effectiveScriptSource(source).adapter_pack_name;
                        const cspPending = runtime.adapterId === 'csp' &&
                            runtime.capabilities.catalog.status === 'pending';
                        const registrationLabel = cspPending
                            ? '待接入'
                            : runtime.adapterRegistered ? '已注册' : '未注册';
                        return (
                            <View key={source.id} style={styles.card}>
                                <View style={styles.cardHeader}>
                                    <View style={styles.cardTitleWrap}>
                                        <Text style={styles.name}>{source.name}</Text>
                                        <Text style={styles.meta}>
                                            {subscriptionNames.get(source.subscription_id) ?? '未知订阅'}
                                            {' · '}{entry.subscriptionEnabled ? '订阅已启用' : '订阅已停用'}
                                        </Text>
                                    </View>
                                    <View style={[styles.registrationBadge, runtime.adapterRegistered ? styles.registered : styles.notRegistered]}>
                                        <Text style={styles.registrationText}>{registrationLabel}</Text>
                                    </View>
                                </View>

                                <View style={styles.toolRow}>
                                    <Text style={styles.capabilityName}>启用片源</Text>
                                    <Switch
                                        accessibilityLabel={`启用片源 ${source.name}`}
                                        value={source.enabled !== 0}
                                        disabled={updating !== null || !!running}
                                        onValueChange={enabled => void toggleSource(source.id, enabled)}
                                    />
                                </View>
                                <Text style={styles.meta}>适配器：{adapterLabel(runtime.adapterId)}</Text>
                                {pack ? <Text style={styles.meta}>扩展包 · {pack}</Text> : null}
                                <Text style={styles.meta}>类型：{source.api_kind} · Site Key：{source.site_key}</Text>
                                <Text style={styles.api} numberOfLines={2}>订阅 API：{source.api}</Text>
                                {(source.api_kind === 'csp-plugin' || source.api_kind === 'java-plugin') &&
                                    <TouchableOpacity style={styles.toolRow} disabled={!!running} onPress={() => setPlugin(source)}>
                                        <Text style={styles.toolLabel}>JVM · JAR / DEX 插件</Text>
                                        <Text style={styles.toolAction}>{pluginState(source)?.origin === 'device' ? '已信任 · 管理' : '检查与管理'}</Text>
                                    </TouchableOpacity>}
                                <TouchableOpacity style={styles.toolRow} disabled={!!running} onPress={() => setEditing(source)}>
                                    <Text style={styles.toolLabel}>
                                        {override ? (override.enabled ? '自定义扩展已启用' : '自定义扩展已停用') : '配置接口、规则或脚本'}
                                    </Text>
                                    <Text style={styles.toolAction}>管理</Text>
                                </TouchableOpacity>

                                <View style={styles.capabilityGrid}>
                                    {CAPABILITY_LABELS.map(([key, label]) => {
                                        const capability = entry.capabilities[key];
                                        return (
                                            <View key={key} style={styles.capabilityRow}>
                                                <Text style={styles.capabilityName}>{label}</Text>
                                                <Text style={[styles.capabilityStatus, { color: statusColor(capability.status) }]}>
                                                    {statusLabel(capability.status)}
                                                </Text>
                                            </View>
                                        );
                                    })}
                                </View>

                                {CAPABILITY_LABELS.some(([key]) => entry.capabilities[key].reason) ? (
                                    <View style={styles.reasonList}>
                                        {CAPABILITY_LABELS.map(([key, label]) => {
                                            const reason = entry.capabilities[key].reason;
                                            if (!reason) return null;
                                            return (
                                                <Text key={key} style={styles.reason}>
                                                    {label}：{reason}
                                                </Text>
                                            );
                                        })}
                                    </View>
                                ) : null}
                                {outcome && <View style={styles.checkResult}>
                                    <Text style={[styles.checkTitle, outcome.status === 'incomplete' && styles.warning,
                                        outcome.status === 'media' && styles.positive]}>{outcome.summary}</Text>
                                    {outcome.checkedAt && <Text style={styles.meta}>{new Date(outcome.checkedAt).toLocaleString()}</Text>}
                                    {outcome.details.length > 0 && <Text style={styles.meta}>{outcome.details.join(' · ')}</Text>}
                                </View>}
                                {canCheckSource(entry) && <View style={styles.footer}>
                                    <TouchableOpacity disabled={!!running || updating !== null} style={styles.runButton}
                                        onPress={() => askToCheck([entry])}>
                                        <Text style={[styles.link, !!running && styles.muted]}>{outcome ? '重新检测' : '检测此源'}</Text>
                                    </TouchableOpacity>
                                    {outcome?.sample && <TouchableOpacity style={styles.runButton}
                                        onPress={() => outcome.sample && openSample(outcome.sample)}>
                                        <Text style={styles.link}>打开详情试播</Text>
                                    </TouchableOpacity>}
                                </View>}
                            </View>
                        );
                    }} />
                </>
            )}
            {plugin && <CspPluginEditor source={plugin} sources={entries.map(entry => entry.source)}
                onClose={() => setPlugin(null)} onChange={refreshPlugins} />}
            {editing ? (
                <ScriptExtensionEditor key={editing.id} source={editing} onClose={() => setEditing(null)} onSaved={saveExtension} />
            ) : null}
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: ui.page, paddingHorizontal: 16 },
    content: { paddingBottom: 36 },
    list: { flex: 1 },
    link: { color: ui.accent, fontWeight: '600', fontSize: 14 },
    search: { backgroundColor: ui.surface, color: ui.text, borderRadius: 11, paddingHorizontal: 14, paddingVertical: 10, minHeight: 44, fontSize: 15 },
    filters: { flexDirection: 'row', gap: 7, marginTop: 10, flexWrap: 'wrap' },
    chip: { backgroundColor: ui.fill, paddingHorizontal: 10, borderRadius: 15, paddingVertical: 8 },
    selectedChip: { backgroundColor: ui.selected },
    chipText: { color: ui.secondary, fontSize: 12 },
    selectedText: { color: ui.text, fontWeight: '700' },
    batch: { flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'space-between' },
    batchAction: { paddingVertical: 13 },
    runInfo: { flex: 1, color: ui.secondary, fontSize: 13 },
    description: { color: ui.secondary, fontSize: 12, lineHeight: 17, marginBottom: 12 },
    toolRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingVertical: 12, minHeight: 44 },
    toolLabel: { flex: 1, color: ui.text, fontSize: 13 },
    toolAction: { color: ui.accent, fontSize: 13, fontWeight: '600' },
    footer: { flexDirection: 'row', gap: 10, marginTop: 12 },
    runButton: { flex: 1, alignItems: 'center', backgroundColor: ui.fill, borderRadius: 10, paddingVertical: 13 },
    checkResult: { marginTop: 12 },
    checkTitle: { color: ui.accent, fontWeight: '600', fontSize: 14 },
    warning: { color: ui.warning },
    positive: { color: ui.success },
    muted: { color: ui.secondary },
    center: { alignItems: 'center', justifyContent: 'center', paddingTop: 60 },
    text: { color: ui.text, fontSize: 13, marginTop: 7 },
    error: { color: ui.danger, fontSize: 14 },
    card: { backgroundColor: ui.surface, borderRadius: 12, padding: 16, marginBottom: 14 },
    cardHeader: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 8 },
    cardTitleWrap: { flex: 1, paddingRight: 12 },
    name: { color: ui.text, fontSize: 17, fontWeight: '700' },
    meta: { color: ui.secondary, fontSize: 12, marginTop: 6, lineHeight: 17 },
    api: { color: ui.secondary, fontSize: 11, marginTop: 8, lineHeight: 16 },
    registrationBadge: { paddingHorizontal: 9, paddingVertical: 5, borderRadius: 12 },
    registered: { backgroundColor: ui.fill },
    notRegistered: { backgroundColor: ui.fill },
    registrationText: { color: ui.text, fontSize: 11, fontWeight: '600' },
    capabilityGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 14 },
    capabilityRow: { width: '48%', backgroundColor: ui.fill, borderRadius: 8, paddingHorizontal: 10, paddingVertical: 8, flexDirection: 'row', justifyContent: 'space-between' },
    capabilityName: { color: ui.text, fontSize: 12 },
    capabilityStatus: { fontSize: 12, fontWeight: '700' },
    reasonList: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: ui.separator, marginTop: 12, paddingTop: 10 },
    reason: { color: ui.warning, fontSize: 11, lineHeight: 16, marginTop: 3 },
});
