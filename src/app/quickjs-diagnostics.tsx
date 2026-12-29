import { useState } from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import {
    createQuickJSRuntimeSession,
    QuickJSEvaluationStatus,
    QuickJSRuntimeError,
} from '@/services/script-runtimes/quickjs-runtime';

type TestResult = {
    name: string;
    status: 'passed' | 'failed';
    message: string;
};

type RuntimeTest = {
    name: string;
    run: () => Promise<void>;
};

const QUICKJS_DIAGNOSTIC_TEST_COUNT = 11;

function assertEqual(actual: unknown, expected: unknown, message: string): void {
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
        throw new Error(
            `${message} Expected: ${JSON.stringify(expected)}, received: ${JSON.stringify(actual)}.`,
        );
    }
}

function delay(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export default function QuickJSDiagnosticsScreen() {
    const [running, setRunning] = useState(false);
    const [results, setResults] = useState<TestResult[]>([]);

    const runAllTests = async () => {
        if (running) {
            return;
        }

        setRunning(true);
        setResults([]);

        const tests: RuntimeTest[] = [
            {
                name: 'Session 创建与基础执行',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        const result = await session.execute('1 + 2');
                        assertEqual(result, 3, '基础运算结果不正确。');
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: '同一 Session 状态保留',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        await session.execute('globalThis.__marcoQuickJSTest = 40');
                        const result = await session.execute(
                            'globalThis.__marcoQuickJSTest + 2',
                        );
                        assertEqual(result, 42, 'Session 未保留之前定义的变量。');
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: '不同 Session 相互隔离',
                run: async () => {
                    const first = await createQuickJSRuntimeSession();
                    const second = await createQuickJSRuntimeSession();

                    try {
                        await first.execute('globalThis.__marcoIsolationProbe = "first"');
                        const result = await second.execute(
                            'typeof globalThis.__marcoIsolationProbe',
                        );
                        assertEqual(result, 'undefined', '不同 Session 之间发生了变量泄漏。');
                    } finally {
                        await Promise.all([first.dispose(), second.dispose()]);
                    }
                },
            },
            {
                name: 'JSON 对象与数组序列化',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        const result = await session.execute(
                            '({ name: "Marco", values: [1, 2, 3], enabled: true })',
                        );

                        assertEqual(
                            result,
                            { name: 'Marco', values: [1, 2, 3], enabled: true },
                            'JSON 结构化结果不正确。',
                        );
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: 'JavaScript 异常捕获',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        try {
                            await session.execute(
                                'throw new Error("quickjs-test-error")',
                            );
                            throw new Error('预期的 JavaScript 异常没有被捕获。');
                        } catch (error) {
                            if (
                                !(error instanceof QuickJSRuntimeError) ||
                                error.status !== QuickJSEvaluationStatus.ERROR
                            ) {
                                throw error;
                            }

                            if (!error.message.includes('quickjs-test-error')) {
                                throw new Error('异常消息内容不正确。');
                            }
                        }
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: '执行超时中断',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        try {
                            await session.execute('while (true) {}', {
                                timeoutMs: 300,
                            });
                            throw new Error('无限循环没有按预期超时。');
                        } catch (error) {
                            if (
                                !(error instanceof QuickJSRuntimeError) ||
                                error.status !== QuickJSEvaluationStatus.TIMEOUT
                            ) {
                                throw error;
                            }
                        }
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: '执行期间主动取消',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        const pending = session
                            .execute('while (true) {}', { timeoutMs: 10_000 })
                            .then(
                                () => ({ succeeded: true as const }),
                                (error: unknown) => ({
                                    succeeded: false as const,
                                    error,
                                }),
                            );

                        await delay(150);

                        const accepted = await session.cancel();
                        if (!accepted) {
                            throw new Error('原生层没有接受取消请求。');
                        }

                        const outcome = await pending;

                        if (outcome.succeeded) {
                            throw new Error('执行意外完成，未观察到取消结果。');
                        }

                        if (
                            !(outcome.error instanceof QuickJSRuntimeError) ||
                            outcome.error.status !== QuickJSEvaluationStatus.CANCELLED
                        ) {
                            throw outcome.error;
                        }
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: 'Spider HTTP 宿主 API 注入',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        const result = await session.execute(
                            '({ fetch: typeof fetch, request: typeof request, req: typeof req, get: typeof get, post: typeof post })',
                        );
                        assertEqual(
                            result,
                            { fetch: 'function', request: 'function', req: 'function', get: 'function', post: 'function' },
                            'QuickJS HTTP 宿主 API 未完整注入。',
                        );
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: 'Session 销毁与释放',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();
                    const disposed = await session.dispose();

                    assertEqual(disposed, true, 'Session 未成功销毁。');

                    try {
                        await session.execute('1 + 1');
                        throw new Error('已销毁的 Session 仍然允许执行。');
                    } catch (error) {
                        if (
                            error instanceof Error &&
                            error.message === '已销毁的 Session 仍然允许执行。'
                        ) {
                            throw error;
                        }

                        if (
                            !(error instanceof Error) ||
                            !error.message.includes('disposed')
                        ) {
                            throw error;
                        }
                    }
                },
            },
            {
                name: 'Memory limit (64 MiB)',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        try {
                            await session.execute(
                                '(new ArrayBuffer(96 * 1024 * 1024), 1)',
                            );
                            throw new Error('Memory limit was not enforced.');
                        } catch (error) {
                            if (
                                !(error instanceof QuickJSRuntimeError) ||
                                error.status !== QuickJSEvaluationStatus.ERROR ||
                                !error.message.toLowerCase().includes('out of memory')
                            ) {
                                throw error;
                            }
                        }
                    } finally {
                        await session.dispose();
                    }
                },
            },
            {
                name: 'Stack limit (256 KiB)',
                run: async () => {
                    const session = await createQuickJSRuntimeSession();

                    try {
                        try {
                            await session.execute(
                                '(function recurse() { return recurse(); })()',
                            );
                            throw new Error('Stack limit was not enforced.');
                        } catch (error) {
                            if (
                                !(error instanceof QuickJSRuntimeError) ||
                                error.status !== QuickJSEvaluationStatus.ERROR ||
                                !/stack|overflow|recursion/i.test(error.message)
                            ) {
                                throw error;
                            }
                        }
                    } finally {
                        await session.dispose();
                    }
                },
            },        ];

        try {
            for (const test of tests) {
                try {
                    await test.run();
                    setResults((current) => [
                        ...current,
                        {
                            name: test.name,
                            status: 'passed',
                            message: '测试通过',
                        },
                    ]);
                } catch (error) {
                    setResults((current) => [
                        ...current,
                        {
                            name: test.name,
                            status: 'failed',
                            message: errorMessage(error),
                        },
                    ]);
                }
            }
        } finally {
            setRunning(false);
        }
    };

    const passedCount = results.filter((item) => item.status === 'passed').length;
    const failedCount = results.filter((item) => item.status === 'failed').length;

    return (
        <View style={styles.container}>
            <Text style={styles.title}>QuickJS Runtime Diagnostics</Text>
            <Text style={styles.description}>
                独立原生运行时真机验证。测试不会修改影视源、数据库或现有页面。
            </Text>

            <Pressable
                accessibilityRole="button"
                disabled={running}
                onPress={() => void runAllTests()}
                style={({ pressed }) => [
                    styles.primaryButton,
                    (pressed || running) && styles.buttonPressed,
                ]}
            >
                {running ? (
                    <ActivityIndicator color="#FFFFFF" />
                ) : (
                    <Text style={styles.primaryButtonText}>运行全部 {QUICKJS_DIAGNOSTIC_TEST_COUNT} 项测试</Text>
                )}
            </Pressable>

            <Pressable
                accessibilityRole="button"
                disabled={running || results.length === 0}
                onPress={() => setResults([])}
                style={styles.secondaryButton}
            >
                <Text style={styles.secondaryButtonText}>清空测试记录</Text>
            </Pressable>

            <View style={styles.summary}>
                <Text style={styles.summaryText}>
                    已完成 {results.length}/{QUICKJS_DIAGNOSTIC_TEST_COUNT}
                </Text>
                <Text style={styles.passedText}>通过 {passedCount}</Text>
                <Text style={styles.failedText}>失败 {failedCount}</Text>
            </View>

            <ScrollView
                style={styles.results}
                contentContainerStyle={styles.resultsContent}
            >
                {results.length === 0 ? (
                    <Text style={styles.emptyText}>
                        尚未运行测试。点击上方按钮开始。
                    </Text>
                ) : (
                    results.map((result, index) => (
                        <View
                            key={`${result.name}-${index}`}
                            style={styles.resultCard}
                        >
                            <View style={styles.resultHeader}>
                                <Text style={styles.resultName}>
                                    {index + 1}. {result.name}
                                </Text>
                                <Text
                                    style={
                                        result.status === 'passed'
                                            ? styles.passedText
                                            : styles.failedText
                                    }
                                >
                                    {result.status === 'passed' ? '通过' : '失败'}
                                </Text>
                            </View>
                            <Text style={styles.resultMessage}>
                                {result.message}
                            </Text>
                        </View>
                    ))
                )}

                {!running && results.length === QUICKJS_DIAGNOSTIC_TEST_COUNT && (
                    <Text style={styles.completionText}>
                        {failedCount === 0
                            ? '全部测试通过。QuickJS Runtime 与 Spider HTTP 宿主接口基础验收成功。'
                            : `测试结束：${failedCount} 项失败，请检查失败详情。`}
                    </Text>
                )}
            </ScrollView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#090B10',
        paddingTop: 64,
        paddingHorizontal: 20,
    },
    title: {
        color: '#FFFFFF',
        fontSize: 21,
        fontWeight: '700',
        marginBottom: 10,
    },
    description: {
        color: '#A8ADB8',
        fontSize: 13,
        lineHeight: 20,
        marginBottom: 22,
    },
    primaryButton: {
        minHeight: 48,
        borderRadius: 10,
        backgroundColor: '#2878D0',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '700',
    },
    buttonPressed: {
        opacity: 0.65,
    },
    secondaryButton: {
        minHeight: 40,
        alignItems: 'center',
        justifyContent: 'center',
        marginTop: 8,
    },
    secondaryButtonText: {
        color: '#A8ADB8',
        fontSize: 13,
    },
    summary: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 18,
        paddingVertical: 16,
        borderBottomWidth: StyleSheet.hairlineWidth,
        borderBottomColor: '#303642',
    },
    summaryText: {
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '600',
    },
    passedText: {
        color: '#70D69B',
        fontSize: 13,
        fontWeight: '600',
    },
    failedText: {
        color: '#FF7777',
        fontSize: 13,
        fontWeight: '600',
    },
    results: {
        flex: 1,
    },
    resultsContent: {
        paddingVertical: 12,
        paddingBottom: 40,
    },
    emptyText: {
        color: '#8E96A5',
        fontSize: 13,
        textAlign: 'center',
        paddingTop: 36,
    },
    resultCard: {
        backgroundColor: '#171B24',
        borderRadius: 10,
        padding: 14,
        marginBottom: 10,
    },
    resultHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 10,
    },
    resultName: {
        flex: 1,
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '600',
    },
    resultMessage: {
        color: '#A8ADB8',
        fontSize: 12,
        lineHeight: 18,
        marginTop: 8,
    },
    completionText: {
        color: '#70D69B',
        fontSize: 13,
        lineHeight: 20,
        marginTop: 12,
        textAlign: 'center',
    },
});