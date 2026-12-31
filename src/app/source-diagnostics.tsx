import { ui } from '@/constants/interface';
import { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    ScrollView,
    Switch,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import type { MovieSourceRuntimeEntry } from '../services/source-library';
import { listMovieSourceRuntimeInfo } from '../services/source-library';
import { listSubscriptions, setMovieSourceEnabled, setMovieSourceOrganization } from '../services/subscriptions';
import type { MovieSourceRecord } from '../types/subscription';
import ScriptExtensionEditor from '../components/script-extension-editor';
import AdvancedEditor from '../components/advanced-script-extension-editor';
import { getSourceRuntimeInfo } from '../services/source-capabilities';
import { isScript, readScriptOverride } from '../services/script-extension-config';
import { FormSheet } from '@/components/form-sheet';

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
        case 'csp': return 'CSP Spider / iOS 单源移植';
        case 'java-plugin': return 'Java JAR/DEX';
        case 'external-code': return '旧版外部代码';
        default: return '未知类型';
    }
}

export default function SourceDiagnosticsScreen() {
    const [entries, setEntries] = useState<MovieSourceRuntimeEntry[]>([]);
    const [subscriptionNames, setSubscriptionNames] = useState<Map<number, string>>(new Map());
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [updating, setUpdating] = useState<number | null>(null);
    const [editing, setEditing] = useState<MovieSourceRecord | null>(null);
    const [organization, setOrganization] = useState<{ source: MovieSourceRecord; group: string; pinned: boolean; search: boolean }>();

    const saveExtension = (source: MovieSourceRecord) => {
        const runtime = getSourceRuntimeInfo(source);
        setEntries(current => current.map(entry => entry.source.id === source.id
            ? { ...entry, source, runtime, capabilities: runtime.capabilities }
            : entry));
        setEditing(null);
    };

    const toggleSource = async (id: number, enabled: boolean) => {
        if (updating !== null) return;
        setUpdating(id);
        try {
            await setMovieSourceEnabled(id, enabled);
            setEntries(current => current.map(entry => entry.source.id === id
                ? { ...entry, source: { ...entry.source, enabled: enabled ? 1 : 0 } }
                : entry));
        } catch (err) {
            Alert.alert('修改失败', err instanceof Error ? err.message : '无法修改影视源状态。');
        } finally {
            setUpdating(null);
        }
    };

    const saveOrganization = async () => {
        if (!organization || updating !== null) return;
        const id = organization.source.id;
        setUpdating(id);
        try {
            const values = await setMovieSourceOrganization(id, organization.group, organization.pinned, organization.search);
            setEntries(current => current.map(entry => entry.source.id === id
                ? { ...entry, source: { ...entry.source, ...values } }
                : entry));
            setOrganization(undefined);
        } catch (err) {
            Alert.alert('保存失败', err instanceof Error ? err.message : '无法保存片源分组。');
        } finally {
            setUpdating(null);
        }
    };

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                const [runtimeEntries, subscriptions] = await Promise.all([
                    listMovieSourceRuntimeInfo(undefined, {
                        includeDisabledSubscriptions: true,
                        includeDisabledSources: true,
                    }),
                    listSubscriptions(),
                ]);

                if (cancelled) return;
                setEntries(runtimeEntries);
                const names = new Map<number, string>();
                for (const item of subscriptions) names.set(item.id, item.name);
                setSubscriptionNames(names);
            } catch (err) {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        void load();
        return () => { cancelled = true; };
    }, []);

    const supportedCount = entries.filter((entry) =>
        entry.capabilities.catalog.status === 'supported',
    ).length;
    const pendingCount = entries.filter((entry) =>
        entry.capabilities.catalog.status === 'pending',
    ).length;
    const unsupportedCount = entries.length - supportedCount - pendingCount;

    return (
        <View style={styles.container}>
            <Text style={styles.description}>
                查看影视源能力、启停片源、设置分组和置顶。
            </Text>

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
                <ScrollView contentContainerStyle={styles.content}>
                    <View style={styles.summaryCard}>
                        <Text style={styles.summaryTitle}>影视源总览</Text>
                        <Text style={styles.summaryText}>共 {entries.length} 个影视源</Text>
                        <View style={styles.summaryRow}>
                            <Text style={[styles.summaryMetric, { color: ui.success }]}>可用 {supportedCount}</Text>
                            <Text style={[styles.summaryMetric, { color: ui.warning }]}>待接入 {pendingCount}</Text>
                            <Text style={[styles.summaryMetric, { color: ui.danger }]}>不支持 {unsupportedCount}</Text>
                        </View>
                    </View>

                    {entries.map((entry) => {
                        const source = entry.source;
                        const runtime = entry.runtime;
                        const override = readScriptOverride(source);
                        const cspPending = runtime.adapterId === 'csp' &&
                            runtime.capabilities.catalog.status === 'pending';
                        const registrationLabel = cspPending
                            ? '移植框架已注册'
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
                                <TouchableOpacity style={styles.capabilityRow} accessibilityRole="button"
                                    onPress={() => setOrganization({ source, group: source.custom_group ?? '',
                                        pinned: source.pinned === 1, search: source.search_enabled !== 0 })}>
                                    <Text style={styles.capabilityName} numberOfLines={1}>{source.pinned ? '已置顶' : source.custom_group || '分组与置顶'}</Text>
                                </TouchableOpacity>

                                <View style={styles.capabilityRow}>
                                    <Text style={styles.capabilityName}>启用片源</Text>
                                    <Switch
                                        accessibilityLabel={`启用片源 ${source.name}`}
                                        value={source.enabled !== 0}
                                        disabled={updating !== null}
                                        onValueChange={enabled => void toggleSource(source.id, enabled)}
                                    />
                                </View>
                                <Text style={styles.meta}>适配器：{adapterLabel(runtime.adapterId)}</Text>
                                <Text style={styles.meta}>类型：{source.api_kind} · Site Key：{source.site_key}</Text>
                                <Text style={styles.api} numberOfLines={2}>订阅 API：{source.api}</Text>
                                <TouchableOpacity style={styles.capabilityRow} onPress={() => setEditing(source)}>
                                    <Text style={styles.meta}>
                                        {override ? (override.enabled ? '自定义扩展已启用' : '自定义扩展已停用') : '配置脚本扩展'}
                                    </Text>
                                    <Text style={styles.capabilityStatus}>管理</Text>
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
                            </View>
                        );
                    })}
                </ScrollView>
            )}
            {editing && !isScript(readScriptOverride(editing)?.runtime || 'javascript') ? (
                <AdvancedEditor key={editing.id} source={editing} onClose={() => setEditing(null)} onSaved={saveExtension} />
            ) : editing ? (
                <ScriptExtensionEditor key={editing.id} source={editing} onClose={() => setEditing(null)} onSaved={saveExtension} />
            ) : null}
            {organization && <FormSheet title={organization.source.name} busy={updating !== null}
                onClose={() => setOrganization(undefined)}>
                <View style={styles.organizationForm}>
                    <Text style={styles.name}>片源分组</Text>
                    <TextInput style={styles.groupInput} value={organization.group} maxLength={60}
                        accessibilityLabel="片源分组" placeholder="默认按所属订阅分组" placeholderTextColor={ui.secondary}
                        onChangeText={group => setOrganization(current => current && { ...current, group })} />
                    <View style={styles.pinRow}>
                        <Text style={styles.text}>置顶片源</Text>
                        <Switch value={organization.pinned} accessibilityLabel="置顶片源"
                            onValueChange={pinned => setOrganization(current => current && { ...current, pinned })} />
                    </View>
                    <View style={styles.pinRow}>
                        <Text style={styles.text}>加入全局搜索</Text>
                        <Switch value={organization.search} accessibilityLabel="加入全局搜索"
                            onValueChange={search => setOrganization(current => current && { ...current, search })} />
                    </View>
                    <TouchableOpacity onPress={() => void saveOrganization()} disabled={updating !== null}
                        accessibilityRole="button" style={styles.groupSave}>
                        <Text style={styles.saveText}>保存</Text>
                    </TouchableOpacity>
                </View>
            </FormSheet>}
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: ui.page, paddingTop: 12, paddingHorizontal: 20 },
    content: { paddingBottom: 36 },
    description: { color: ui.secondary, fontSize: 14, lineHeight: 20, marginBottom: 20 },
    center: { alignItems: 'center', justifyContent: 'center', paddingTop: 60 },
    text: { color: ui.text, fontSize: 13, marginTop: 7 },
    error: { color: ui.danger, fontSize: 14 },
    summaryCard: { backgroundColor: ui.surface, borderRadius: 12, padding: 16, marginBottom: 14 },
    summaryTitle: { color: ui.text, fontSize: 16, fontWeight: '700' },
    summaryText: { color: ui.secondary, fontSize: 13, marginTop: 7 },
    summaryRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 14 },
    summaryMetric: { fontSize: 13, fontWeight: '700' },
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
    organizationForm: { padding: 20, gap: 16 },
    groupInput: { minHeight: 48, paddingHorizontal: 14, borderRadius: 14, backgroundColor: ui.surface, color: ui.text },
    pinRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    groupSave: { alignItems: 'center', backgroundColor: ui.accentFill, borderRadius: 20, padding: 14 },
    saveText: { color: '#fff', fontWeight: '700' },
});
