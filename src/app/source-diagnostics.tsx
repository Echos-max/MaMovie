import { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { listMovieSourceRuntimeInfo } from '@/services/source-library';
import { listSubscriptions } from '@/services/subscriptions';

interface DiagnosticRow {
    sourceId: number;
    subscriptionId: number;
    subscriptionName: string;
    enabled: boolean;
    sourceName: string;
    siteKey: string;
    api: string;
    apiKind: string;
    adapterId: string;
    registered: boolean;
}

export default function SourceDiagnosticsScreen() {
    const [rows, setRows] = useState<DiagnosticRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            try {
                const [entries, subscriptions] = await Promise.all([
                    listMovieSourceRuntimeInfo(),
                    listSubscriptions(),
                ]);

                if (cancelled) {
                    return;
                }

                const result: DiagnosticRow[] = entries
                    .filter((entry) => entry.runtime.adapterId === 'cjys')
                    .map((entry) => {
                        const subscription = subscriptions.find(
                            (item) => item.id === entry.source.subscription_id,
                        );

                        return {
                            sourceId: entry.source.id,
                            subscriptionId: entry.source.subscription_id,
                            subscriptionName: subscription?.name ?? '未知订阅',
                            enabled: subscription?.enabled === 1,
                            sourceName: entry.source.name,
                            siteKey: entry.source.site_key,
                            api: entry.source.api,
                            apiKind: entry.source.api_kind,
                            adapterId: entry.runtime.adapterId,
                            registered: entry.runtime.adapterRegistered,
                        };
                    });

                setRows(result);
            } catch (err) {
                if (!cancelled) {
                    setError(err instanceof Error ? err.message : String(err));
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        };

        void load();

        return () => {
            cancelled = true;
        };
    }, []);

    return (
        <View style={styles.container}>
            <Text style={styles.title}>片源只读诊断</Text>
            <Text style={styles.description}>
                仅读取已启用订阅中的初见影视片源，不会修改数据库。
            </Text>

            {loading ? (
                <View style={styles.center}>
                    <ActivityIndicator size="large" color="#fff" />
                    <Text style={styles.text}>正在读取本地片源...</Text>
                </View>
            ) : error ? (
                <Text style={styles.error}>读取失败：{error}</Text>
            ) : rows.length === 0 ? (
                <Text style={styles.text}>
                    没有找到已启用的初见影视片源。请确认订阅已启用且来源记录仍然存在。
                </Text>
            ) : (
                <ScrollView>
                    <Text style={styles.summary}>
                        找到 {rows.length} 个初见影视片源
                    </Text>

                    {rows.map((row) => (
                        <View key={row.sourceId} style={styles.card}>
                            <Text style={styles.name}>{row.sourceName}</Text>
                            <Text style={styles.text}>
                                Source ID：{row.sourceId}
                            </Text>
                            <Text style={styles.text}>
                                订阅：{row.subscriptionName}
                            </Text>
                            <Text style={styles.text}>
                                订阅 ID：{row.subscriptionId}
                            </Text>
                            <Text style={styles.text}>
                                启用状态：{row.enabled ? '已启用' : '已停用'}
                            </Text>
                            <Text style={styles.text}>
                                Site Key：{row.siteKey}
                            </Text>
                            <Text style={styles.text}>
                                API 类型：{row.apiKind}
                            </Text>
                            <Text style={styles.text}>
                                Adapter：{row.adapterId}
                            </Text>
                            <Text style={styles.text}>
                                适配器注册：{row.registered ? '是' : '否'}
                            </Text>
                            <Text style={styles.text}>
                                API：{row.api}
                            </Text>
                        </View>
                    ))}
                </ScrollView>
            )}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#090B10',
        paddingTop: 70,
        paddingHorizontal: 20,
    },
    title: {
        color: '#fff',
        fontSize: 23,
        fontWeight: '700',
        marginBottom: 10,
    },
    description: {
        color: '#aaa',
        fontSize: 14,
        marginBottom: 24,
    },
    center: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingTop: 60,
    },
    text: {
        color: '#ddd',
        fontSize: 13,
        marginTop: 7,
    },
    error: {
        color: '#ff7777',
        fontSize: 14,
    },
    summary: {
        color: '#7ee0a0',
        fontSize: 16,
        fontWeight: '600',
        marginBottom: 15,
    },
    card: {
        backgroundColor: '#171b24',
        borderRadius: 12,
        padding: 16,
        marginBottom: 14,
    },
    name: {
        color: '#fff',
        fontSize: 17,
        fontWeight: '700',
        marginBottom: 8,
    },
});