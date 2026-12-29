import { useState } from 'react';
import {
    ActivityIndicator,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import { Paths } from 'expo-file-system';
import {
    createPythonSession,
    destroyPythonSession,
    evaluatePython,
    initializeCPython,
} from '../../modules/marco-cpython/src';

type TestResult = {
    name: string;
    status: 'passed' | 'failed';
    message: string;
};

type TestAction = () => Promise<void>;

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

function getPythonHomePath(): string {
    const bundleUri = Paths.bundle.uri;
    if (!bundleUri.startsWith('file://')) {
        throw new Error(`不支持的 Bundle URI：${bundleUri}`);
    }
    const bundlePath = decodeURIComponent(
        bundleUri.replace(/^file:\/\//, '').replace(/\/$/, ''),
    );
    return `${bundlePath}/python`;
}

function assert(condition: boolean, message: string): void {
    if (!condition) throw new Error(message);
}

function assertIncludes(actual: string, expected: string, label: string): void {
    assert(
        actual.includes(expected),
        `${label}：预期包含 ${JSON.stringify(expected)}，实际输出：${JSON.stringify(actual)}`,
    );
}

async function expectRejected(
    action: () => Promise<unknown>,
    label: string,
    expectedError: RegExp,
): Promise<void> {
    try {
        await action();
    } catch (error) {
        const message = errorMessage(error);
        if (!expectedError.test(message)) {
            throw new Error(`${label}：收到非预期异常，预期 ${expectedError}，实际：${message}`);
        }
        return;
    }
    throw new Error(`${label}：预期操作失败，但操作成功返回。`);
}

export default function CPythonDiagnosticsScreen() {
    const [running, setRunning] = useState(false);
    const [results, setResults] = useState<TestResult[]>([]);
    const [pythonHome, setPythonHome] = useState('');

    const runTests = async () => {
        if (running) return;

        setRunning(true);
        setResults([]);

        const activeSessions = new Set<string>();
        let primarySessionId: string | null = null;
        let secondarySessionId: string | null = null;

        const appendResult = (
            name: string,
            status: TestResult['status'],
            message: string,
        ) => {
            setResults((current) => [...current, { name, status, message }]);
        };

        const runCase = async (name: string, action: TestAction) => {
            try {
                await action();
                appendResult(name, 'passed', '验证通过。');
            } catch (error) {
                appendResult(name, 'failed', errorMessage(error));
            }
        };

        try {
            const homePath = getPythonHomePath();
            setPythonHome(homePath);

            const initialized = await initializeCPython(homePath);
            assert(initialized, '原生模块未能成功初始化 CPython。');
            appendResult('CPython 初始化', 'passed', `初始化成功。Home：${homePath}`);

            await runCase('重复初始化幂等性', async () => {
                assert(await initializeCPython(homePath), '重复初始化没有返回成功。');
            });

            primarySessionId = `marco-cpython-diagnostics-primary-${Date.now()}`;
            secondarySessionId = `${primarySessionId}-secondary`;

            assert(
                await createPythonSession(primarySessionId),
                '主 Session 创建失败。',
            );
            activeSessions.add(primarySessionId);
            appendResult('主 Session 创建', 'passed', '成功创建主测试 Session。');

            assert(
                await createPythonSession(secondarySessionId),
                '第二个 Session 创建失败。',
            );
            activeSessions.add(secondarySessionId);
            appendResult('第二个 Session 创建', 'passed', '成功创建独立 Session。');

            const primary = primarySessionId;
            const secondary = secondarySessionId;

            await runCase('重复 Session ID 防护', async () => {
                await expectRejected(
                    () => createPythonSession(primary),
                    '重复创建 Session',
                    /Session already exists/i,
                );
            });

            await runCase('Python 版本与运行环境', async () => {
                const result = await evaluatePython(primary, [
                    'import sys',
                    'import os',
                    'import encodings',
                    'import importlib',
                    'print("PYTHON_VERSION=" + sys.version.split()[0])',
                    'print("PYTHON_PREFIX=" + sys.prefix)',
                    'print("PYTHON_EXECUTABLE=" + str(sys.executable))',
                    'print("PYTHON_STDLIB=" + os.path.join(sys.prefix, "lib", "python3.15"))',
                ].join('\n'));
                assertIncludes(result.output, 'PYTHON_VERSION=3.15.2', 'Python 版本');
                assertIncludes(result.output, 'PYTHON_PREFIX=', 'Python Prefix');
                assertIncludes(result.output, 'PYTHON_STDLIB=', '标准库路径');
            });

            await runCase('标准库模块导入', async () => {
                const result = await evaluatePython(primary, [
                    'import json',
                    'import math',
                    'import datetime',
                    'import collections',
                    'import pathlib',
                    'print("STDLIB_IMPORTS_OK")',
                    'print("JSON=" + json.dumps({"ok": True}))',
                    'print("SQRT=" + str(math.isqrt(81)))',
                    'print("DATE_TYPE=" + datetime.date.__name__)',
                    'print("COUNTER=" + str(collections.Counter("aba")["a"]))',
                    'print("PATH_TYPE=" + pathlib.Path.__name__)',
                ].join('\n'));
                assertIncludes(result.output, 'STDLIB_IMPORTS_OK', '标准库导入');
                assertIncludes(result.output, 'JSON={"ok": true}', 'json 模块');
                assertIncludes(result.output, 'SQRT=9', 'math 模块');
                assertIncludes(result.output, 'COUNTER=2', 'collections 模块');
            });

            await runCase('Session 变量持久性', async () => {
                await evaluatePython(primary, 'marco_runtime_probe = 40');
                const result = await evaluatePython(
                    primary,
                    'print("PERSISTED_VALUE=" + str(marco_runtime_probe + 2))',
                );
                assertIncludes(result.output, 'PERSISTED_VALUE=42', '变量持久性');
            });

            await runCase('Session 全局变量隔离', async () => {
                await evaluatePython(primary, 'marco_private_value = "PRIMARY_ONLY"');
                const result = await evaluatePython(secondary, [
                    'try:',
                    '    marco_private_value',
                    'except NameError:',
                    '    print("SESSION_ISOLATED")',
                    'else:',
                    '    print("SESSION_LEAKED")',
                ].join('\n'));
                assertIncludes(result.output, 'SESSION_ISOLATED', 'Session 隔离');
                assert(!result.output.includes('SESSION_LEAKED'), '变量泄漏到了第二个 Session。');
            });

            await runCase('单行与表达式执行', async () => {
                const result = await evaluatePython(primary, 'print(6 * 7)');
                assertIncludes(result.output, '42', '表达式执行');
            });

            await runCase('多行代码执行', async () => {
                const result = await evaluatePython(
                    primary,
                    'value_a = 12\nvalue_b = 30\nprint(value_a + value_b)',
                );
                assertIncludes(result.output, '42', '多行代码执行');
            });

            await runCase('函数定义与调用', async () => {
                const result = await evaluatePython(primary, [
                    'def marco_add(a, b):',
                    '    return a + b',
                    'print("FUNCTION_RESULT=" + str(marco_add(19, 23)))',
                ].join('\n'));
                assertIncludes(result.output, 'FUNCTION_RESULT=42', '函数执行');
            });

            await runCase('循环与控制流', async () => {
                const result = await evaluatePython(primary, [
                    'total = 0',
                    'for number in range(1, 10):',
                    '    if number % 2 == 0:',
                    '        total += number',
                    'print("LOOP_RESULT=" + str(total))',
                ].join('\n'));
                assertIncludes(result.output, 'LOOP_RESULT=20', '循环执行');
            });

            await runCase('Python 基础数据类型', async () => {
                const result = await evaluatePython(primary, [
                    'print("INT=" + type(7).__name__)',
                    'print("FLOAT=" + type(1.5).__name__)',
                    'print("STRING=" + type("text").__name__)',
                    'print("LIST=" + type([1, 2]).__name__)',
                    'print("DICT=" + type({"a": 1}).__name__)',
                    'print("BOOL=" + type(True).__name__)',
                    'print("NONE=" + type(None).__name__)',
                ].join('\n'));
                for (const value of [
                    'INT=int', 'FLOAT=float', 'STRING=str', 'LIST=list',
                    'DICT=dict', 'BOOL=bool', 'NONE=NoneType',
                ]) {
                    assertIncludes(result.output, value, '数据类型');
                }
            });

            await runCase('中文、Unicode 与 Emoji', async () => {
                const result = await evaluatePython(
                    primary,
                    'print("UNICODE=中文测试 / café / 🚀🎬")',
                );
                assertIncludes(result.output, '中文测试', '中文输出');
                assertIncludes(result.output, 'café', 'Unicode 输出');
                assertIncludes(result.output, '🚀🎬', 'Emoji 输出');
            });

            await runCase('标准输出捕获', async () => {
                const result = await evaluatePython(primary, 'print("STDOUT_CAPTURE_OK")');
                assertIncludes(result.output, 'STDOUT_CAPTURE_OK', 'stdout 捕获');
            });

            await runCase('标准错误捕获', async () => {
                const result = await evaluatePython(
                    primary,
                    'import sys\nprint("STDERR_CAPTURE_OK", file=sys.stderr)',
                );
                assertIncludes(result.output, 'STDERR_CAPTURE_OK', 'stderr 捕获');
            });

            await runCase('stdout 与 stderr 混合捕获', async () => {
                const result = await evaluatePython(primary, [
                    'import sys',
                    'print("MIXED_STDOUT")',
                    'print("MIXED_STDERR", file=sys.stderr)',
                    'print("MIXED_STDOUT_END")',
                ].join('\n'));
                assertIncludes(result.output, 'MIXED_STDOUT', '混合输出 stdout');
                assertIncludes(result.output, 'MIXED_STDERR', '混合输出 stderr');
                assertIncludes(result.output, 'MIXED_STDOUT_END', '混合输出结束标记');
            });

            await runCase('空输出处理', async () => {
                const result = await evaluatePython(primary, 'marco_silent_value = 123');
                assert(result.output === '', `预期空输出，实际得到：${JSON.stringify(result.output)}`);
            });

            await runCase('连续多次输出', async () => {
                const result = await evaluatePython(
                    primary,
                    'print("OUTPUT_ONE")\nprint("OUTPUT_TWO")\nprint("OUTPUT_THREE")',
                );
                for (const value of ['OUTPUT_ONE', 'OUTPUT_TWO', 'OUTPUT_THREE']) {
                    assertIncludes(result.output, value, '连续输出');
                }
            });

            await runCase('语法异常捕获', async () => {
                await expectRejected(
                    () => evaluatePython(primary, 'if True print("syntax error")'),
                    '语法错误代码执行',
                    /SyntaxError/,
                );
            });

            await runCase('运行时异常捕获', async () => {
                await expectRejected(
                    () => evaluatePython(primary, 'marco_runtime_error = 1 / 0'),
                    '运行时异常代码执行',
                    /ZeroDivisionError/,
                );
            });

            await runCase('Python 脚本执行超时保护', async () => {
                try {
                    await evaluatePython(primary, 'while True:\n    pass', 500);
                    throw new Error('无限循环没有按预期触发执行超时。');
                } catch (error) {
                    if (error instanceof Error && error.message.includes('无限循环没有按预期')) {
                        throw error;
                    }
                    if (!(error instanceof Error) || !error.message.toLowerCase().includes('timed out')) {
                        throw new Error(`预期超时异常，实际结果：${errorMessage(error)}`);
                    }
                }
            });

            await runCase('异常后解释器恢复', async () => {
                const result = await evaluatePython(
                    primary,
                    'print("RECOVERY_VALUE=" + str(20 + 22))',
                );
                assertIncludes(result.output, 'RECOVERY_VALUE=42', '异常后继续执行');
            });

            await runCase('异常后输出流恢复', async () => {
                const result = await evaluatePython(primary, 'print("OUTPUT_STREAM_RECOVERED")');
                assertIncludes(result.output, 'OUTPUT_STREAM_RECOVERED', '输出流恢复');
            });

            await runCase('不存在的 Session 执行保护', async () => {
                await expectRejected(
                    () => evaluatePython(`${primary}-missing`, 'print("invalid")'),
                    '不存在的 Session 执行',
                    /Python session not found/i,
                );
            });

            await runCase('不存在的 Session 销毁保护', async () => {
                await expectRejected(
                    () => destroyPythonSession(`${primary}-missing`),
                    '不存在的 Session 销毁',
                    /Python session not found/i,
                );
            });

            await runCase('多 Session 排队调用与结果隔离', async () => {
                const [first, second, third, fourth] = await Promise.all([
                    evaluatePython(primary, 'print("QUEUE_PRIMARY_1")'),
                    evaluatePython(secondary, 'print("QUEUE_SECONDARY_1")'),
                    evaluatePython(primary, 'print("QUEUE_PRIMARY_2")'),
                    evaluatePython(secondary, 'print("QUEUE_SECONDARY_2")'),
                ]);
                assertIncludes(first.output, 'QUEUE_PRIMARY_1', '主 Session 第一次排队调用');
                assertIncludes(second.output, 'QUEUE_SECONDARY_1', '第二 Session 第一次排队调用');
                assertIncludes(third.output, 'QUEUE_PRIMARY_2', '主 Session 第二次排队调用');
                assertIncludes(fourth.output, 'QUEUE_SECONDARY_2', '第二 Session 第二次排队调用');
            });

            await runCase('连续重复执行稳定性（20 次）', async () => {
                for (let index = 0; index < 20; index += 1) {
                    const result = await evaluatePython(
                        primary,
                        `print("REPEAT_${index}=" + str(${index} * 2))`,
                    );
                    assertIncludes(result.output, `REPEAT_${index}=${index * 2}`, `第 ${index + 1} 次执行`);
                }
            });

            await runCase('多轮 Session 创建、执行与销毁（5 轮）', async () => {
                for (let index = 0; index < 5; index += 1) {
                    const temporaryId = `${primary}-stress-${index}`;
                    assert(await createPythonSession(temporaryId), `第 ${index + 1} 轮创建失败。`);
                    activeSessions.add(temporaryId);

                    try {
                        const result = await evaluatePython(
                            temporaryId,
                            `print("STRESS_ROUND=${index + 1}")`,
                        );
                        assertIncludes(result.output, `STRESS_ROUND=${index + 1}`, '压力轮次执行');
                    } finally {
                        // 每轮独立清理，避免执行失败时把临时 Session 留到最终清理阶段。
                        const destroyed = await destroyPythonSession(temporaryId);
                        if (destroyed) {
                            activeSessions.delete(temporaryId);
                        } else {
                            throw new Error(`第 ${index + 1} 轮销毁失败。`);
                        }
                    }
                }
            });

            await runCase('主 Session 正常销毁', async () => {
                assert(await destroyPythonSession(primary), '主 Session 销毁失败。');
                activeSessions.delete(primary);
            });

            await runCase('已销毁 Session 执行保护', async () => {
                await expectRejected(
                    () => evaluatePython(primary, 'print("after destroy")'),
                    '访问已销毁的 Session',
                    /Python session not found/i,
                );
            });

            await runCase('重复销毁保护', async () => {
                await expectRejected(
                    () => destroyPythonSession(primary),
                    '重复销毁 Session',
                    /Python session not found/i,
                );
            });

            await runCase('第二个 Session 正常销毁', async () => {
                assert(await destroyPythonSession(secondary), '第二个 Session 销毁失败。');
                activeSessions.delete(secondary);
            });

            await runCase('全部测试 Session 清理确认', async () => {
                assert(activeSessions.size === 0, `仍有 ${activeSessions.size} 个未清理 Session。`);
            });
        } catch (error) {
            appendResult('测试初始化或执行流程', 'failed', errorMessage(error));
        } finally {
            for (const sessionId of Array.from(activeSessions)) {
                try {
                    const destroyed = await destroyPythonSession(sessionId);
                    if (destroyed) activeSessions.delete(sessionId);
                    appendResult(
                        '异常后的 Session 清理',
                        destroyed ? 'passed' : 'failed',
                        destroyed ? `已清理 Session：${sessionId}` : `清理失败：${sessionId}`,
                    );
                } catch (error) {
                    appendResult(
                        '异常后的 Session 清理',
                        'failed',
                        `${sessionId}：${errorMessage(error)}`,
                    );
                }
            }
            appendResult(
                '最终 Session 清理确认',
                activeSessions.size === 0 ? 'passed' : 'failed',
                activeSessions.size === 0
                    ? '所有已登记的 Session 均已清理。'
                    : `仍有 ${activeSessions.size} 个 Session 未清理。`,
            );
            setRunning(false);
        }
    };

    const passedCount = results.filter((result) => result.status === 'passed').length;
    const failedCount = results.filter((result) => result.status === 'failed').length;

    return (
        <View style={styles.container}>
            <Text style={styles.title}>CPython Runtime Diagnostics</Text>
            <Text style={styles.description}>
                全面验证内嵌 CPython 3.15.2，包括运行环境、Session 隔离、代码执行、数据类型、
                Unicode、标准输出与错误输出、异常恢复、排队调用及资源清理。不修改业务数据。
            </Text>

            <Pressable
                accessibilityRole="button"
                disabled={running}
                onPress={() => void runTests()}
                style={({ pressed }) => [
                    styles.primaryButton,
                    (pressed || running) && styles.buttonPressed,
                ]}
            >
                {running ? (
                    <ActivityIndicator color="#FFFFFF" />
                ) : (
                    <Text style={styles.primaryButtonText}>运行 CPython 测试</Text>
                )}
            </Pressable>

            <View style={styles.summary}>
                <Text style={styles.summaryText}>已完成 {results.length} 项</Text>
                <Text style={styles.passedText}>通过 {passedCount}</Text>
                <Text style={styles.failedText}>失败 {failedCount}</Text>
            </View>

            {pythonHome ? (
                <Text style={styles.path}>Python Home：{pythonHome}</Text>
            ) : null}

            <ScrollView style={styles.results} contentContainerStyle={styles.resultsContent}>
                {results.length === 0 ? (
                    <Text style={styles.emptyText}>尚未运行测试。点击上方按钮开始。</Text>
                ) : (
                    results.map((result, index) => (
                        <View key={`${result.name}-${index}`} style={styles.resultCard}>
                            <View style={styles.resultHeader}>
                                <Text style={styles.resultName}>
                                    {index + 1}. {result.name}
                                </Text>
                                <Text
                                    style={result.status === 'passed' ? styles.passedText : styles.failedText}
                                >
                                    {result.status === 'passed' ? '通过' : '失败'}
                                </Text>
                            </View>
                            <Text style={styles.resultMessage}>{result.message}</Text>
                        </View>
                    ))
                )}

                {!running && results.length > 0 ? (
                    <Text style={styles.completionText}>
                        {failedCount === 0
                            ? 'CPython Runtime 自动化测试全部通过。'
                            : `测试结束：${failedCount} 项失败，请检查详情。`}
                    </Text>
                ) : null}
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
        color: '#AAAAAA',
        fontSize: 14,
        lineHeight: 21,
        marginBottom: 22,
    },
    primaryButton: {
        minHeight: 48,
        borderRadius: 10,
        backgroundColor: '#2867D8',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 16,
    },
    buttonPressed: {
        opacity: 0.65,
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '600',
    },
    summary: {
        flexDirection: 'row',
        gap: 18,
        marginTop: 20,
        marginBottom: 12,
    },
    summaryText: {
        color: '#DDDDDD',
        fontSize: 13,
    },
    passedText: {
        color: '#7EE0A0',
        fontSize: 13,
    },
    failedText: {
        color: '#FF7777',
        fontSize: 13,
    },
    path: {
        color: '#999999',
        fontSize: 11,
        marginBottom: 12,
    },
    results: {
        flex: 1,
    },
    resultsContent: {
        paddingBottom: 32,
    },
    emptyText: {
        color: '#999999',
        fontSize: 13,
        paddingVertical: 24,
        textAlign: 'center',
    },
    resultCard: {
        backgroundColor: '#171B24',
        borderRadius: 10,
        padding: 14,
        marginBottom: 10,
    },
    resultHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: 12,
    },
    resultName: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: '600',
        flex: 1,
    },
    resultMessage: {
        color: '#BBBBBB',
        fontSize: 12,
        lineHeight: 18,
        marginTop: 8,
    },
    completionText: {
        color: '#DDDDDD',
        fontSize: 13,
        paddingVertical: 16,
    },
});
