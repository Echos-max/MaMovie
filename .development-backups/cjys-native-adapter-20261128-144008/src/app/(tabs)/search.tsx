import React from 'react';
import {
    View,
    Text,
    StyleSheet,
    TextInput,
    TouchableOpacity,
    StatusBar,
    Keyboard,
    TouchableWithoutFeedback,
    ScrollView
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';

export default function SearchScreen() {
    return (
        // 1. 点击空白处收起键盘
        <TouchableWithoutFeedback onPress={Keyboard.dismiss}>
            <View style={styles.container}>
                <StatusBar barStyle="dark-content" />

                <View style={styles.header}>
                    <Text style={styles.title}>全局搜索</Text>
                </View>

                <View style={styles.searchBar}>
                    <Ionicons name="search" size={20} color="#999" />
                    <TextInput
                        placeholder="搜索影片"
                        placeholderTextColor="#999"
                        style={styles.input}
                        // 2. 设置回车键为“搜索”，并点击收起键盘
                        returnKeyType="search"
                        onSubmitEditing={Keyboard.dismiss}
                        clearButtonMode="while-editing" // iOS 下自带清除按钮
                    />
                </View>

                {/* 3. 将内容区域改为 ScrollView，滑动时自动收起键盘 */}
                <ScrollView
                    keyboardShouldPersistTaps="handled"
                    keyboardDismissMode="on-drag"
                    showsVerticalScrollIndicator={false}
                    contentContainerStyle={{ flexGrow: 1 }}
                >
                    <View style={styles.historyHeader}>
                        <Text style={styles.historyTitle}>搜索历史</Text>
                        <TouchableOpacity><Text style={styles.clearBtn}>清空</Text></TouchableOpacity>
                    </View>

                    {/* 历史记录项 */}
                    <TouchableOpacity style={styles.historyItem}>
                        <View style={styles.historyLeft}>
                            <Ionicons name="time-outline" size={20} color="#666" style={{marginRight: 10}} />
                            <Text style={styles.historyText}>末路兼职</Text>
                        </View>
                        <View style={styles.historyRight}>
                            <TouchableOpacity><Ionicons name="close" size={20} color="#999" style={{marginRight: 15}} /></TouchableOpacity>
                            <TouchableOpacity><Ionicons name="arrow-up-outline" size={20} color="#999" style={{transform: [{rotate: '45deg'}]}} /></TouchableOpacity>
                        </View>
                    </TouchableOpacity>

                    {/* 此处可以继续添加搜索结果或更多历史记录 */}
                </ScrollView>

            </View>
        </TouchableWithoutFeedback>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#FAFAFA' },
    header: { paddingTop: 60, alignItems: 'center', paddingBottom: 20 },
    title: { fontSize: 18, fontWeight: 'bold' },
    searchBar: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', marginHorizontal: 20, height: 50, borderRadius: 25, paddingHorizontal: 20, marginBottom: 30, borderWidth: 1, borderColor: '#EEE' },
    input: { flex: 1, marginLeft: 10, fontSize: 16, height: '100%' },
    historyHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 15 },
    historyTitle: { fontSize: 18, fontWeight: 'bold' },
    clearBtn: { color: '#999', fontSize: 14 },
    historyItem: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#fff', marginHorizontal: 20, height: 55, borderRadius: 27.5, paddingHorizontal: 20, borderWidth: 1, borderColor: '#EEE' },
    historyLeft: { flexDirection: 'row', alignItems: 'center' },
    historyText: { fontSize: 16, color: '#333' },
    historyRight: { flexDirection: 'row', alignItems: 'center' },
});