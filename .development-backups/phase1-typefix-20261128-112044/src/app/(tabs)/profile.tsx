import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity, ScrollView, StatusBar } from 'react-native';
import { Ionicons, Feather } from '@expo/vector-icons';
import { useRouter } from 'expo-router'; // 1. 引入 router

export default function SettingsScreen() {
  const router = useRouter();
  return (
      <View style={styles.container}>
        <StatusBar barStyle="dark-content" />

        <View style={styles.header}>
          <Text style={styles.headerTitle}>设置</Text>
        </View>

        <ScrollView contentContainerStyle={{ paddingBottom: 100 }} showsVerticalScrollIndicator={false}>
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <Text style={styles.sectionTitle}>订阅</Text>
              <TouchableOpacity
                  style={styles.row}
                  onPress={() => router.push('/add-subscription')} // 2. 添加跳转逻辑
              >
                <View style={styles.rowLeft}>
                  <Ionicons name="add" size={20} color="#4A90E2" />
                  <Text style={[styles.rowText, {color: '#4A90E2'}]}>添加订阅</Text>
                </View>
              </TouchableOpacity>
            </View>
            {/*订阅展示*/}
            <View style={styles.card}>
              <View style={styles.row}>
                <View style={styles.rowLeft}><Ionicons name="list" size={20} color="#4A90E2" /><Text style={styles.rowText}>王二小</Text></View>
                <View style={styles.rowRight}><Text style={styles.rowValue}>96 个来源</Text><Ionicons name="chevron-forward" size={18} color="#CCC" /></View>
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
                <View style={styles.rowLeft}><Ionicons name="list" size={20} color="#999" /><Text style={styles.rowText}>1</Text></View>
                <View style={styles.rowRight}><Text style={styles.rowValue}>关</Text><Ionicons name="chevron-forward" size={18} color="#CCC" /></View>
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
                <View style={styles.rowLeft}><Ionicons name="list" size={20} color="#999" /><Text style={styles.rowText}>肥猫</Text></View>
                <View style={styles.rowRight}><Text style={styles.rowValue}>关</Text><Ionicons name="chevron-forward" size={18} color="#CCC" /></View>
              </View>
              <View style={styles.divider} />
              <View style={styles.divider} />
              <View style={styles.row}>
                <View style={styles.rowLeft}><Feather name="arrow-up-down" size={20} color="#4A90E2" /><Text style={styles.rowText}>调整订阅顺序</Text></View>
                <Ionicons name="chevron-forward" size={18} color="#CCC" />
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
                <View style={styles.rowLeft}><Feather name="trash-2" size={20} color="#FF6B6B" /><Text style={styles.rowText}>移除订阅</Text></View>
                <Ionicons name="chevron-forward" size={18} color="#CCC" />
              </View>
              <View style={styles.divider} />
              <View style={styles.row}>
              </View>
            </View>
          </View>
        </ScrollView>
      </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  header: { flexDirection: 'row', justifyContent: 'center',fontSize:30,fontWeight:'bold', alignItems: 'center', paddingTop: 60, paddingHorizontal: 20, paddingBottom: 20 },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  section: { marginBottom: 25 },
  sectionHeader: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 20, marginBottom: 10, alignItems: 'center' },
  sectionTitle: { fontSize: 16, fontWeight: 'bold', paddingHorizontal: 20, marginBottom: 10 },
  card: { backgroundColor: '#fff', borderRadius: 15, marginHorizontal: 20, overflow: 'hidden' },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 15, paddingHorizontal: 15 },
  rowLeft: { flexDirection: 'row', alignItems: 'center' },
  rowText: { fontSize: 16, marginLeft: 15 },
  rowRight: { flexDirection: 'row', alignItems: 'center' },
  rowValue: { color: '#999', marginRight: 10 },
  divider: { height: 1, backgroundColor: '#F0F0F0', marginLeft: 50 },
  footerText: { color: '#999', fontSize: 12, marginTop: 10, marginHorizontal: 20 },
});