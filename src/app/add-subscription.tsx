import React, { useRef, useState } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TextInput,
    TouchableOpacity,
    StatusBar,
    KeyboardAvoidingView,
    Platform,
    ScrollView,
    Alert
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { addSubscription } from '../services/subscriptions';

export default function AddSubscriptionScreen() {
    const router = useRouter();

    const [url, setUrl] = useState('');
    const [name, setName] = useState('');

    const submittingRef = useRef(false);

    const isAddEnabled = url.trim().length > 0;

    const handleCancel = () => {
        router.back();
    };

    const handleAdd = async () => {
        if (!isAddEnabled || submittingRef.current) return;

        submittingRef.current = true;

        try {
            const result = await addSubscription({
                url: url.trim(),
                name: name.trim() || undefined,
            });

            Alert.alert(
                '添加成功',
                `已导入 ${result.source_count} 个影视资源站。`,
                [
                    {
                        text: '确定',
                        onPress: () => router.back(),
                    },
                ],
            );
        } catch (error) {
            const message =
                error instanceof Error
                    ? error.message
                    : '添加订阅失败，请稍后重试。';

            Alert.alert('添加失败', message);
        } finally {
            submittingRef.current = false;
        }
    };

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
                    <Text style={styles.headerBtnText}>取消</Text>
                </TouchableOpacity>

                <Text style={styles.headerTitle}>添加订阅</Text>

                <TouchableOpacity
                    style={[styles.headerBtn, !isAddEnabled && styles.headerBtnDisabled]}
                    onPress={handleAdd}
                    disabled={!isAddEnabled}
                    activeOpacity={0.7}
                >
                    <Text style={[styles.headerBtnText, !isAddEnabled && styles.headerBtnTextDisabled]}>
                        添加
                    </Text>
                </TouchableOpacity>
            </View>

            <ScrollView contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">

                <View style={styles.inputCard}>
                    <TextInput
                        style={styles.input}
                        placeholder="订阅地址（TVBox JSON、M3U 或 TXT）"
                        placeholderTextColor="#B0B0B0"
                        value={url}
                        onChangeText={setUrl}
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

                <Text style={styles.hintText}>
                    粘贴 TVBox JSON 订阅地址、M3U / TXT 直播列表地址，或 AList 服务器地址。
                </Text>

                <TouchableOpacity style={styles.fileAddBtn} activeOpacity={0.7}>
                    <View style={styles.fileIconContainer}>
                        <Ionicons name="document-text" size={18} color="#fff" />
                        <View style={styles.plusIcon}>
                            <Ionicons name="add" size={12} color="#fff" />
                        </View>
                    </View>
                    <Text style={styles.fileAddText}>从文件添加...</Text>
                </TouchableOpacity>

                <Text style={styles.hintTextSmall}>
                    TVBox JSON 订阅、M3U / TXT 直播列表，或单个 Python (.py) 或 JavaScript (.js) 爬虫。
                </Text>

            </ScrollView>
        </KeyboardAvoidingView>
    );
}

// 样式部分原封不动，如果你之前的样式有丢失，请保留此样式
const styles = StyleSheet.create({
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
    divider: { height: 1, backgroundColor: '#F0F0F0' },
    hintText: { fontSize: 13, color: '#8E8E93', marginTop: 12, marginBottom: 25, lineHeight: 18, paddingHorizontal: 4 },
    fileAddBtn: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFF', height: 60, borderRadius: 16, paddingHorizontal: 16, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.05, shadowRadius: 10, elevation: 2 },
    fileIconContainer: { width: 28, height: 28, backgroundColor: '#FF8A65', borderRadius: 6, justifyContent: 'center', alignItems: 'center', marginRight: 12, position: 'relative' },
    plusIcon: { position: 'absolute', bottom: -4, right: -4, backgroundColor: '#4A90E2', width: 14, height: 14, borderRadius: 7, justifyContent: 'center', alignItems: 'center', borderWidth: 1, borderColor: '#FFF' },
    fileAddText: { fontSize: 16, color: '#007AFF', fontWeight: '500' },
    hintTextSmall: { fontSize: 13, color: '#8E8E93', marginTop: 12, lineHeight: 18, paddingHorizontal: 4 },
});