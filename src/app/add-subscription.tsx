import React, { useEffect, useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TextInput,
    TouchableOpacity,
    StatusBar,
    KeyboardAvoidingView,
    FlatList,
    Platform,
    ScrollView,
    Alert,
    Switch,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { addLocalScriptSubscription, addLocalSubscription, addSubscription, importDepotEntries,
    SubscriptionImportCancelled, type SubscriptionImportReview } from '../services/subscriptions';
import { checkSubscriptionBeforeImport } from '../services/subscription-preflight';
import type { SourceCheckResult } from '../services/source-check';
import { readSubscriptionShareLink } from '../services/subscription-url';
import { pickScriptFile, pickSubscriptionFile } from '../services/subscription-file-picker';
import { readDepot, SubscriptionDepot, type DepotEntry } from '../services/subscription-depot';
import { catalogJar, catalogDex, catalogEntry, jvmSampleFile } from '../services/jvm-catalog';
import { jvmModule } from '../services/source-adapters/csp-jvm-plugins';

export default function AddSubscriptionScreen() {
    const { importUrl, importName } = useLocalSearchParams<{ importUrl?: string; importName?: string }>();
    const params = new URLSearchParams();
    if (typeof importUrl === 'string') params.set('url', importUrl);
    if (typeof importName === 'string') params.set('name', importName);
    const request = readSubscriptionShareLink('marcomovie://import?' + params.toString());
    return <SubscriptionForm key={request ? JSON.stringify(request) : 'manual'} request={request} />;
}

function SubscriptionForm({ request }: { request: ReturnType<typeof readSubscriptionShareLink> }) {
    const router = useRouter();
    const [url, setUrl] = useState(request?.url ?? '');
    const [name, setName] = useState(request?.name ?? '');
    const [file, setFile] = useState<Awaited<ReturnType<typeof pickSubscriptionFile>>>(null);
    const [script, setScript] = useState<Awaited<ReturnType<typeof pickScriptFile>>>(null);
    const [pickingFile, setPickingFile] = useState(false);
    const [saving, setSaving] = useState(false);
    const [choices, setChoices] = useState<DepotEntry[]>([]);
    const [selected, setSelected] = useState(new Set<string>());
    const [processed, setProcessed] = useState(0);
    const [preflight, setPreflight] = useState(false);
    const [review, setReview] = useState<{
        name: string; sites: { siteKey: string; name: string }[]; results: Record<number, SourceCheckResult>;
    } | null>(null);

    const submittingRef = useRef(false);
    const reviewRef = useRef<((accept: boolean) => void) | null>(null);
    const mounted = useRef(true);

    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
            reviewRef.current?.(false);
            reviewRef.current = null;
        };
    }, []);

    const canTestJvm = __DEV__ && [catalogJar, catalogDex].every(address =>
        jvmModule()?.supportsBundledPlugin?.(catalogEntry, address, ''));

    const isAddEnabled = Boolean(review) || (
        (choices.length ? selected.size > 0 : Boolean(file || script || url.trim())) && !pickingFile && !saving
    );

    const close = () => {
        if (router.canGoBack()) router.back();
        else router.replace('/(tabs)/profile');
    };

    const finishReview = (accept: boolean) => {
        const finish = reviewRef.current;
        reviewRef.current = null;
        setReview(null);
        finish?.(accept);
    };

    const reviewImport: SubscriptionImportReview = (config, name, script) => {
        if (!mounted.current) return Promise.resolve(false);
        return new Promise(resolve => {
            reviewRef.current = resolve;
            const active = () => mounted.current && reviewRef.current === resolve;
            setReview({ name, sites: config.sites, results: {} });
            void checkSubscriptionBeforeImport(config, active, (index, result) => {
                if (active()) setReview(current => current && active() ? {
                    ...current, results: { ...current.results, [index]: result },
                } : current);
            }, script);
        });
    };

    const showChoices = (entries: DepotEntry[]) => {
        setChoices(entries);
        setSelected(new Set());
        setProcessed(0);
    };

    const handleChooseFile = async (kind: 'config' | 'script') => {
        if (pickingFile || submittingRef.current) return;
        setPickingFile(true);
        try {
            if (kind === 'script') {
                const selected = await pickScriptFile();
                if (selected) {
                    setScript(selected);
                    setFile(null);
                    setUrl('');
                }
            } else {
                const selected = await pickSubscriptionFile();
                if (selected) {
                    setFile(selected);
                    setScript(null);
                    setUrl('');
                }
            }
        } catch (error) {
            Alert.alert('无法打开配置文件', error instanceof Error ? error.message : '读取文件失败。');
        } finally {
            setPickingFile(false);
        }
    };

    const handleCancel = () => {
        if (review) return finishReview(false);
        if (submittingRef.current) return;
        if (choices.length) return showChoices([]);
        close();
    };

    const handleAdd = async () => {
        if (review) return finishReview(true);
        if (!isAddEnabled || submittingRef.current) return;

        submittingRef.current = true;
        setSaving(true);
        try {
            if (choices.length) {
                setProcessed(0);
                const report = await importDepotEntries(choices.filter(entry => selected.has(entry.url)), setProcessed,
                    preflight ? reviewImport : undefined);
                if (!mounted.current) return;
                const remaining = choices.filter(entry => !selected.has(entry.url));
                const retry = report.failed.map(failure => failure.entry);
                const next = [...new Map([...remaining, ...report.nested, ...retry].map(entry => [entry.url, entry])).values()];
                showChoices(next);
                setSelected(new Set(retry.map(entry => entry.url)));
                const summary = [
                    `新导入 ${report.added.length} 个，已存在 ${report.skipped} 个，失败 ${report.failed.length} 个。`,
                    report.cancelled ? `已跳过 ${report.cancelled} 个订阅。` : '',
                    report.nested.length ? `发现 ${report.nested.length} 个下级配置，可继续选择。` : '',
                    ...report.failed.slice(0, 3).map(({ entry, error }) => `${entry.name} · ${error}`),
                ].filter(Boolean);
                Alert.alert('批量导入', summary.join('\n'), [{ text: '确定', onPress: () => { if (!next.length) close(); } }]);
                return;
            }
            const pasted = /^\s*(?:\{|\[|\/\/)/.test(url)
                ? { name: (name.trim() || '粘贴配置') + '.json', bytes: new TextEncoder().encode(url) }
                : null;
            const config = file ?? pasted;
            if (!script && !config) {
                const addresses = url.split(/\r?\n/).map(address => address.trim()).filter(Boolean);
                if (addresses.length > 1) {
                    const depot = readDepot(addresses, null);
                    if (depot) {
                        showChoices(depot.entries);
                        setSelected(new Set(depot.entries.map(entry => entry.url)));
                        return;
                    }
                }
            }
            const shared = readSubscriptionShareLink(url);
            const inspect = preflight ? reviewImport : undefined;
            const result = script
                ? await addLocalScriptSubscription(script, name.trim(), inspect)
                : config ? await addLocalSubscription(config, name.trim(), inspect)
                    : await addSubscription({ url: shared?.url ?? url.trim(), name: name.trim() || shared?.name }, inspect);

            if (!mounted.current) return;
            Alert.alert(
                '添加成功',
                `已导入 ${result.source_count} 个影视资源站。`,
                [
                    {
                        text: '确定',
                        onPress: close,
                    },
                ],
            );
        } catch (error) {
            if (!mounted.current || error instanceof SubscriptionImportCancelled) return;
            if (error instanceof SubscriptionDepot) {
                showChoices(error.entries);
                return;
            }
            const message =
                error instanceof Error
                    ? error.message
                    : '添加订阅失败，请稍后重试。';

            Alert.alert('添加失败', message);
        } finally {
            submittingRef.current = false;
            if (mounted.current) setSaving(false);
        }
    };

    const checked = review ? Object.values(review.results).filter(result => result.status !== 'checking').length : 0;

    return (
        <KeyboardAvoidingView
            style={styles.container}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <StatusBar barStyle="dark-content" />

            {/* 顶部导航栏 */}
            <View style={styles.header}>
                <TouchableOpacity
                    style={styles.headerBtn}
                    onPress={handleCancel}
                    activeOpacity={0.7}
                >
                    <Text style={styles.headerBtnText}>{review ? '跳过' : choices.length ? '返回' : '取消'}</Text>
                </TouchableOpacity>

                <Text style={styles.headerTitle}>{review ? '片源预检' : choices.length ? '选择订阅' : '添加订阅'}</Text>

                <TouchableOpacity
                    style={[styles.headerBtn, !isAddEnabled && styles.headerBtnDisabled]}
                    onPress={handleAdd}
                    disabled={!isAddEnabled}
                    activeOpacity={0.7}
                >
                    <Text style={[styles.headerBtnText, !isAddEnabled && styles.headerBtnTextDisabled]}>
                        {review ? checked < review.sites.length ? '直接导入' : '确认导入' : choices.length ? saving ? `${processed}/${selected.size}` : `导入 ${selected.size}` : '添加'}
                    </Text>
                </TouchableOpacity>
            </View>

            {review ? (
                <FlatList
                    data={review.sites}
                    contentContainerStyle={styles.depotList}
                    keyExtractor={item => item.siteKey}
                    ListHeaderComponent={<Text style={styles.hintText}>
                        {review.name} · 已检测 {checked}/{review.sites.length}。确认后保存整份订阅。
                    </Text>}
                    renderItem={({ item, index }) => (
                        <View style={styles.depotRow}>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.headerBtnText}>{item.name}</Text>
                                <Text style={styles.host}>{review.results[index]?.summary ?? '等待检测'}</Text>
                            </View>
                        </View>
                    )}
                />
            ) : choices.length ? (
                <FlatList
                    data={choices}
                    contentContainerStyle={styles.depotList}
                    keyExtractor={item => item.url}
                    extraData={selected}
                    ListHeaderComponent={<>
                        <TouchableOpacity disabled={saving} onPress={() => setSelected(
                            selected.size === choices.length ? new Set() : new Set(choices.map(item => item.url)),
                        )} style={styles.fileButton}>
                            <Text style={styles.headerBtnText}>{selected.size === choices.length ? '取消全选' : '全选'} · {choices.length} 个配置</Text>
                        </TouchableOpacity>
                        <View style={styles.switchRow}>
                            <Text style={styles.headerBtnText}>导入前检测片源</Text>
                            <Switch accessibilityLabel="导入前检测片源" value={preflight} onValueChange={setPreflight} disabled={saving} />
                        </View>
                    </>}
                    renderItem={({ item }) => (
                        <TouchableOpacity
                            accessibilityRole="checkbox"
                            accessibilityState={{ checked: selected.has(item.url) }}
                            style={styles.depotRow}
                            disabled={saving}
                            onPress={() => setSelected(current => {
                                const next = new Set(current);
                                if (next.has(item.url)) next.delete(item.url);
                                else next.add(item.url);
                                return next;
                            })}
                        >
                            <View style={{ flex: 1 }}>
                                <Text style={styles.headerBtnText}>{item.name}</Text>
                                <Text numberOfLines={1} style={styles.host}>{new URL(item.url).hostname}</Text>
                            </View>
                            <Text style={styles.check}>{selected.has(item.url) ? '✓' : '○'}</Text>
                        </TouchableOpacity>
                    )}
                />
            ) : (
            <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">

                <View style={styles.inputCard}>
                    <TextInput
                        style={styles.sourceInput}
                        placeholder="订阅、多仓、脚本地址或 JSON 内容"
                        placeholderTextColor="#B0B0B0"
                        value={url}
                        onChangeText={value => {
                            setUrl(value);
                            setFile(null);
                            setScript(null);
                        }}
                        editable={!saving && !pickingFile}
                        multiline
                        autoCapitalize="none"
                        autoCorrect={false}
                    />

                    <View style={styles.divider} />

                    <TextInput
                        style={styles.input}
                        placeholder="名称（可选）"
                        placeholderTextColor="#B0B0B0"
                        value={name}
                        onChangeText={setName}
                    />
                </View>

                <TouchableOpacity style={styles.fileButton} onLongPress={canTestJvm ? () => { setFile(jvmSampleFile()); setName('JVM 选集试播'); setScript(null); setUrl(''); } : undefined}
                    onPress={() => void handleChooseFile('config')} disabled={pickingFile || saving}>
                    <Text style={styles.headerBtnText}>{file ? file.name : '选择本地 JSON 配置文件'}</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.fileButton} onPress={() => void handleChooseFile('script')} disabled={pickingFile || saving}>
                    <Text style={styles.headerBtnText}>{script ? script.name : '选择本地 JS / Python 脚本'}</Text>
                </TouchableOpacity>
                {file || script ? (
                    <TouchableOpacity onPress={() => { setFile(null); setScript(null); }} disabled={saving} style={styles.fileButton}>
                        <Text style={styles.hintTextSmall}>移除所选文件</Text>
                    </TouchableOpacity>
                ) : null}

                <View style={styles.switchRow}>
                    <Text style={styles.headerBtnText}>导入前检测片源</Text>
                    <Switch accessibilityLabel="导入前检测片源" value={preflight} onValueChange={setPreflight} disabled={saving} />
                </View>

                <Text style={styles.hintText}>
                    一行一个地址可批量添加，也可以从多仓选择订阅。
                </Text>

                <Text style={styles.hintTextSmall}>
                    Drpy 引擎和规则可在「影视源与扩展管理」中配对。
                </Text>

            </ScrollView>)}
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    depotList: { paddingHorizontal: 20, paddingBottom: 48 },
    depotRow: { flexDirection: 'row', alignItems: 'center', padding: 15, backgroundColor: '#fff', marginTop: 6, borderRadius: 14 },
    host: { color: '#686873', fontSize: 12, marginTop: 5 },
    check: { color: '#1265C4', fontSize: 22, paddingLeft: 14 },
    container: { flex: 1, backgroundColor: '#F2F2F6' },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingTop: Platform.OS === 'ios' ? 60 : 40, paddingHorizontal: 20, paddingBottom: 20 },
    headerTitle: { fontSize: 18, fontWeight: '600', color: '#000' },
    headerBtn: { paddingVertical: 8, paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#FFF', borderWidth: 1, borderColor: '#E5E5EA', minWidth: 64, alignItems: 'center' },
    headerBtnDisabled: { backgroundColor: 'transparent', borderColor: '#D1D1D6' },
    headerBtnText: { fontSize: 16, color: '#000', fontWeight: '500' },
    headerBtnTextDisabled: { color: '#C7C7CC' },
    scrollContent: { paddingHorizontal: 20, paddingTop: 10 },
    inputCard: { backgroundColor: '#FFF', borderRadius: 16, paddingHorizontal: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 2 },
    input: { height: 56, fontSize: 16, color: '#333' },
    sourceInput: { minHeight: 56, maxHeight: 160, paddingVertical: 16, fontSize: 16, color: '#333', textAlignVertical: 'top' },
    divider: { height: 1, backgroundColor: '#F0F0F0' },
    fileButton: { minHeight: 44, paddingHorizontal: 12, justifyContent: 'center', marginTop: 8 },
    switchRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 44, paddingHorizontal: 12 },
    hintText: { fontSize: 13, color: '#8E8E93', marginTop: 12, marginBottom: 25, lineHeight: 18, paddingHorizontal: 4 },
    hintTextSmall: { fontSize: 13, color: '#8E8E93', marginTop: 12, lineHeight: 18, paddingHorizontal: 4 },
});
