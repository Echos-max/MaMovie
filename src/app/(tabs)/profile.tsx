import React, { useCallback, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  StatusBar,
  Modal,
  TextInput,
  Switch,
  Alert,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Share,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { openBrowserAsync } from 'expo-web-browser';
import { useFocusEffect, useRouter } from 'expo-router';
import {
  editSubscription,
  listSubscriptions,
  listMovieSources,
  localSubscriptionFileName,
  isLocalScriptSubscription,
  replaceLocalScriptSubscription,
  replaceLocalSubscription,
  refreshAllSubscriptions,
  moveSubscription,
  removeSubscription,
  refreshSubscription,
  saveSubscriptionRefreshMode,
  setSubscriptionEnabled,
} from '../../services/subscriptions';
import type { MovieSourceRecord, SubscriptionRecord } from '../../types/subscription';
import { pickScriptFile, pickSubscriptionFile } from '../../services/subscription-file-picker';
import { readSubscriptionRefreshMode, subscriptionRefreshModes, type SubscriptionRefreshMode } from '../../services/subscription-refresh';
import { makeSubscriptionShareLink } from '../../services/subscription-url';
import { catPawSettingsSite, resolveCatPawSettings } from '../../services/source-adapters/catpaw-adapter';

export default function SettingsScreen() {
  const router = useRouter();
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  const [selectedSubscription, setSelectedSubscription] =
    useState<SubscriptionRecord | null>(null);
  const [editName, setEditName] = useState('');
  const [editUrl, setEditUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [autoRefresh, setAutoRefresh] = useState<SubscriptionRefreshMode>('off');
  const [showRefreshModes, setShowRefreshModes] = useState(false);
  const [settingsSource, setSettingsSource] = useState<MovieSourceRecord>();
  const [openingSettings, setOpeningSettings] = useState(false);
  const subscriptionId = selectedSubscription?.id;
  const syncedAt = selectedSubscription?.last_synced_at;

  React.useEffect(() => {
    let active = true;
    if (subscriptionId !== undefined) {
      void listMovieSources(subscriptionId).then(sources => {
        if (active) setSettingsSource(sources.find(source => catPawSettingsSite(source)));
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [subscriptionId, syncedAt]);

  const openSourceSettings = async () => {
    if (!settingsSource || openingSettings) return;
    setOpeningSettings(true);
    try { await openBrowserAsync(await resolveCatPawSettings(settingsSource)); }
    catch (error) {
      Alert.alert('无法打开配置中心', error instanceof Error ? error.message : '请稍后重试。');
    } finally { setOpeningSettings(false); }
  };

  const refreshSubscriptions = useCallback(async () => {
    const records = await listSubscriptions();
    setSubscriptions(records);

    setSelectedSubscription((current) => {
      if (!current) {
        return null;
      }

      return records.find((item) => item.id === current.id) ?? null;
    });

    return records;
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;

      listSubscriptions()
        .then((records) => {
          if (active) {
            setSubscriptions(records);
          }
        })
        .catch((error) => {
          console.error('读取订阅列表失败：', error);
        });
      readSubscriptionRefreshMode().then(mode => {
        if (active) setAutoRefresh(mode);
      }).catch(() => console.warn('无法读取订阅自动刷新设置。'));

      return () => {
        active = false;
      };
    }, []),
  );

  const selectRefreshMode = async (mode: SubscriptionRefreshMode) => {
    setShowRefreshModes(false);
    try {
      await saveSubscriptionRefreshMode(mode);
      setAutoRefresh(mode);
    } catch {
      Alert.alert('保存失败', '无法保存自动刷新周期。');
    }
  };

  const openSubscriptionManager = (subscription: SubscriptionRecord) => {
    setSelectedSubscription(subscription);
    setEditName(subscription.name);
    setEditUrl(subscription.url);
  };

  const shareSubscription = async () => {
    if (!selectedSubscription) return;
    try {
      const message = makeSubscriptionShareLink(selectedSubscription.url, selectedSubscription.name);
      await Share.share({ message });
    } catch {
      Alert.alert('无法分享订阅', '请检查订阅地址后重试。');
    }
  };

  const closeSubscriptionManager = () => {
    if (saving || updating) {
      return;
    }

    setSelectedSubscription(null);
  };

  const handleSave = async () => {
    if (!selectedSubscription || saving || updating) {
      return;
    }

    if (!editName.trim()) {
      Alert.alert('提示', '请输入订阅名称。');
      return;
    }

    if (!localSubscriptionFileName(selectedSubscription.url) && !editUrl.trim()) {
      Alert.alert('提示', '请输入订阅地址。');
      return;
    }

    setSaving(true);

    try {
      const saved = await editSubscription({
        id: selectedSubscription.id,
        name: editName.trim(),
        url: editUrl.trim(),
      });

      await refreshSubscriptions();
      setSelectedSubscription(saved);
      setEditName(saved.name);
      setEditUrl(saved.url);

      Alert.alert('保存成功', '订阅信息已更新。');
    } catch (error) {
      Alert.alert(
        '保存失败',
        error instanceof Error ? error.message : '订阅更新失败，请稍后重试。',
      );
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (enabled: boolean) => {
    if (!selectedSubscription || updating || saving) {
      return;
    }

    setUpdating(true);

    try {
      await setSubscriptionEnabled(selectedSubscription.id, enabled);

      setSelectedSubscription((current) =>
        current ? { ...current, enabled: enabled ? 1 : 0 } : null,
      );

      setSubscriptions((current) =>
        current.map((item) =>
          item.id === selectedSubscription.id
            ? { ...item, enabled: enabled ? 1 : 0 }
            : item,
        ),
      );
    } catch (error) {
      Alert.alert(
        '操作失败',
        error instanceof Error ? error.message : '修改订阅状态失败。',
      );
    } finally {
      setUpdating(false);
    }
  };

  const handleMove = async (direction: 'up' | 'down') => {
    if (!selectedSubscription || updating || saving) {
      return;
    }

    setUpdating(true);

    try {
      await moveSubscription(selectedSubscription.id, direction);
      await refreshSubscriptions();
    } catch (error) {
      Alert.alert(
        '调整失败',
        error instanceof Error ? error.message : '调整订阅顺序失败。',
      );
    } finally {
      setUpdating(false);
    }
  };

  const handleRefreshAll = async () => {
    if (refreshingAll || updating || saving) return;
    setRefreshingAll(true);
    try {
      const report = await refreshAllSubscriptions();
      await refreshSubscriptions();
      const failedSummary = report.failed.slice(0, 3)
        .map((item) => `${item.name}：${item.error}`)
        .join('\n');
      const suffix = report.failed.length > 3
        ? `\n另有 ${report.failed.length - 3} 个订阅失败。`
        : '';
      Alert.alert(
        '全部刷新完成',
        `成功 ${report.succeeded.length} 个，失败 ${report.failed.length} 个。${report.localSkipped ? `本地配置 ${report.localSkipped} 个需手动替换。` : ''}${failedSummary ? `\n${failedSummary}${suffix}` : ''}`,
      );
    } catch (error) {
      Alert.alert('刷新失败', error instanceof Error ? error.message : '无法刷新订阅列表。');
    } finally {
      setRefreshingAll(false);
    }
  };

  const handleRefresh = async () => {
    if (!selectedSubscription || updating || saving) return;
    setUpdating(true);
    try {
      if (isLocalScriptSubscription(selectedSubscription.url)) {
        const script = await pickScriptFile();
        if (!script) return;
        await replaceLocalScriptSubscription(selectedSubscription.id, script);
        await refreshSubscriptions();
        Alert.alert('替换成功', '本地脚本已更新。');
        return;
      }
      const isLocal = localSubscriptionFileName(selectedSubscription.url) !== null;
      const file = isLocal ? await pickSubscriptionFile() : null;
      if (isLocal && !file) return;
      const refreshed = file
        ? await replaceLocalSubscription(selectedSubscription.id, file.bytes)
        : await refreshSubscription(selectedSubscription.id);
      await refreshSubscriptions();
      setSelectedSubscription(refreshed);
      setEditName(refreshed.name);
      setEditUrl(refreshed.url);
      Alert.alert('刷新成功', `已更新 ${refreshed.source_count} 个影视源。`);
    } catch (error) {
      const message = error instanceof Error ? error.message : '订阅刷新失败。';
      const records = await refreshSubscriptions();
      const refreshed = records.find((item) => item.id === selectedSubscription.id);
      if (refreshed) setSelectedSubscription(refreshed);
      Alert.alert('刷新失败', message);
    } finally {
      setUpdating(false);
    }
  };

  const handleDelete = () => {
    if (!selectedSubscription || updating || saving) {
      return;
    }

    Alert.alert(
      '删除订阅',
      `确定删除「${selectedSubscription.name}」吗？该订阅关联的影视来源也会一并删除，此操作无法撤销。`,
      [
        { text: '取消', style: 'cancel' },
        {
          text: '删除',
          style: 'destructive',
          onPress: async () => {
            if (!selectedSubscription) {
              return;
            }

            setUpdating(true);

            try {
              await removeSubscription(selectedSubscription.id);
              setSelectedSubscription(null);
              await refreshSubscriptions();
            } catch (error) {
              Alert.alert(
                '删除失败',
                error instanceof Error ? error.message : '删除订阅失败。',
              );
            } finally {
              setUpdating(false);
            }
          },
        },
      ],
    );
  };

  const localFileName = selectedSubscription ? localSubscriptionFileName(selectedSubscription.url) : null;
  const selectedIndex = selectedSubscription
    ? subscriptions.findIndex(
        (item) => item.id === selectedSubscription.id,
      )
    : -1;

  return (
    <View style={styles.container}>
      <StatusBar barStyle="dark-content" />

      <View style={styles.header}>
        <Text style={styles.headerTitle}>设置</Text>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingBottom: 100 }}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>订阅</Text>
            <View style={styles.sectionActions}>
              <TouchableOpacity
                style={styles.headerAction}
                onPress={handleRefreshAll}
                disabled={refreshingAll || updating || subscriptions.length === 0}
              >
                {refreshingAll ? (
                  <ActivityIndicator size="small" color="#4A90E2" />
                ) : (
                  <Ionicons name="refresh" size={16} color="#4A90E2" />
                )}
                <Text style={styles.headerActionText}>全部刷新</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.headerAction}
                onLongPress={() => router.push('/extensions')}
                onPress={() => router.push('/add-subscription')}
              >
                <Ionicons name="add" size={18} color="#4A90E2" />
                <Text style={styles.headerActionText}>添加订阅</Text>
              </TouchableOpacity>
            </View>
          </View>

          <View style={styles.card}>
            <TouchableOpacity
              style={styles.row}
              onPress={() => setShowRefreshModes(visible => !visible)}
              accessibilityRole="button"
              accessibilityState={{ expanded: showRefreshModes }}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="time-outline" size={20} color="#4A90E2" />
                <Text style={styles.rowText}>自动刷新</Text>
              </View>
              <View style={styles.rowRight}>
                <Text style={styles.rowValue}>{subscriptionRefreshModes.find(([mode]) => mode === autoRefresh)?.[1]}</Text>
                <Ionicons name={showRefreshModes ? 'chevron-up' : 'chevron-down'} size={18} color="#CCC" />
              </View>
            </TouchableOpacity>
            {showRefreshModes && subscriptionRefreshModes.map(([mode, label]) => (
              <TouchableOpacity
                key={mode}
                style={styles.row}
                onPress={() => void selectRefreshMode(mode)}
                accessibilityRole="radio"
                accessibilityState={{ checked: autoRefresh === mode }}
              >
                <Text style={styles.rowText}>{label}</Text>
                {autoRefresh === mode && <Ionicons name="checkmark" size={18} color="#4A90E2" />}
              </TouchableOpacity>
            ))}
            {subscriptions.length > 0 && <View style={styles.divider} />}
            {subscriptions.map((subscription) => (
              <React.Fragment key={subscription.id}>
                <TouchableOpacity
                  style={styles.row}
                  activeOpacity={0.7}
                  onPress={() => openSubscriptionManager(subscription)}
                >
                  <View style={styles.rowLeft}>
                    <Ionicons
                      name="list"
                      size={20}
                      color={subscription.enabled ? '#4A90E2' : '#999'}
                    />
                    <Text style={styles.rowText} numberOfLines={1}>
                      {subscription.name}
                    </Text>
                  </View>

                  <View style={styles.rowRight}>
                    <Text style={styles.rowValue}>
                      {subscription.status === 'error'
                        ? '更新失败'
                        : subscription.enabled
                          ? `${subscription.source_count} 个来源`
                          : '关'}
                    </Text>
                    <Ionicons
                      name="chevron-forward"
                      size={18}
                      color="#CCC"
                    />
                  </View>
                </TouchableOpacity>

                <View style={styles.divider} />
              </React.Fragment>
            ))}
          </View>
        </View>

        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionTitle}>运行诊断</Text>
          </View>
          <View style={styles.card}>
            <TouchableOpacity
              style={styles.row}
              activeOpacity={0.7}
              onLongPress={() => router.push('/advanced-source-diagnostics')}
              onPress={() => router.push('/source-diagnostics')}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="analytics-outline" size={20} color="#4A90E2" />
                <Text style={styles.rowText}>影视源与扩展管理</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#CCC" />
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity
              style={styles.row}
              activeOpacity={0.7}
              onPress={() => router.push('/quickjs-diagnostics')}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="code-slash-outline" size={20} color="#4A90E2" />
                <Text style={styles.rowText}>JavaScript / QuickJS 诊断</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#CCC" />
            </TouchableOpacity>
            <View style={styles.divider} />
            <TouchableOpacity
              style={styles.row}
              activeOpacity={0.7}
              onPress={() => router.push('/cpython-diagnostics')}
            >
              <View style={styles.rowLeft}>
                <Ionicons name="terminal-outline" size={20} color="#4A90E2" />
                <Text style={styles.rowText}>Python / CPython 诊断</Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color="#CCC" />
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>

      <Modal
        visible={selectedSubscription !== null}
        transparent
        animationType="slide"
        statusBarTranslucent
        onRequestClose={closeSubscriptionManager}
      >
        <View style={styles.modalRoot}>
          <TouchableOpacity
            activeOpacity={1}
            style={styles.modalBackdrop}
            onPress={closeSubscriptionManager}
          />

          <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.keyboardContainer}
          >
            <View style={styles.sheet}>
              <View style={styles.sheetHandle} />

              <View style={styles.sheetHeader}>
                <Text style={styles.sheetTitle}>订阅管理</Text>
                <TouchableOpacity
                  onPress={closeSubscriptionManager}
                  disabled={saving || updating}
                  hitSlop={10}
                >
                  <Ionicons name="close" size={24} color="#666" />
                </TouchableOpacity>
              </View>

              {selectedSubscription && (
                <ScrollView
                  keyboardShouldPersistTaps="handled"
                  showsVerticalScrollIndicator={false}
                  contentContainerStyle={styles.sheetContent}
                >
                  <Text style={styles.fieldLabel}>订阅名称</Text>
                  <TextInput
                    value={editName}
                    onChangeText={setEditName}
                    placeholder="请输入订阅名称"
                    placeholderTextColor="#AAA"
                    style={styles.input}
                    editable={!saving && !updating}
                    maxLength={80}
                    autoCapitalize="none"
                  />

                  <Text style={styles.fieldLabel}>{localFileName ? '本地配置' : '订阅地址'}</Text>
                  <TextInput
                    value={localFileName ?? editUrl}
                    onChangeText={setEditUrl}
                    placeholder="请输入 HTTP 或 HTTPS 订阅地址"
                    placeholderTextColor="#AAA"
                    style={[styles.input, styles.urlInput]}
                    editable={!localFileName && !saving && !updating}
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    multiline
                  />

                  <View style={styles.subscriptionStatus}>
                    <Text style={styles.statusText}>
                      当前包含 {selectedSubscription.source_count} 个影视源
                    </Text>
                    <Text style={styles.statusText}>
                      最近刷新：{selectedSubscription.last_synced_at
                        ? new Date(selectedSubscription.last_synced_at).toLocaleString()
                        : '尚未刷新'}
                    </Text>
                    {selectedSubscription.last_error ? (
                      <Text style={styles.statusError}>
                        最近错误：{selectedSubscription.last_error}
                      </Text>
                    ) : null}
                  </View>

                  <TouchableOpacity
                    style={[styles.refreshButton, (saving || updating) && styles.disabledButton]}
                    disabled={saving || updating}
                    onPress={handleRefresh}
                  >
                    {updating ? (
                      <ActivityIndicator color="#4A90E2" />
                    ) : (
                      <>
                        <Ionicons name="refresh" size={18} color="#4A90E2" />
                        <Text style={styles.refreshButtonText}>{localFileName ? (isLocalScriptSubscription(selectedSubscription.url) ? '替换脚本' : '替换配置文件') : '立即刷新订阅'}</Text>
                      </>
                    )}
                  </TouchableOpacity>

                  {!localFileName && <TouchableOpacity
                    style={styles.refreshButton}
                    disabled={saving || updating}
                    onPress={shareSubscription}
                  >
                    <Ionicons name="share-outline" size={18} color="#4A90E2" />
                    <Text style={styles.refreshButtonText}>分享订阅链接</Text>
                  </TouchableOpacity>}
                  {settingsSource?.subscription_id === selectedSubscription.id && <TouchableOpacity
                    style={styles.refreshButton}
                    disabled={saving || updating || openingSettings}
                    onPress={openSourceSettings}
                  >
                    <Ionicons name="settings-outline" size={18} color="#4A90E2" />
                    <Text style={styles.refreshButtonText}>{openingSettings ? '正在打开配置中心…' : 'CatPawOpen 配置中心'}</Text>
                  </TouchableOpacity>}

                  <View style={styles.managerRow}>
                    <View style={styles.managerTextGroup}>
                      <Text style={styles.managerTitle}>启用订阅</Text>
                      <Text style={styles.managerDescription}>
                        单独控制该订阅是否启用
                      </Text>
                    </View>
                    <Switch
                      value={selectedSubscription.enabled === 1}
                      onValueChange={handleToggle}
                      disabled={saving || updating}
                      trackColor={{ false: '#D5D5D5', true: '#4A90E2' }}
                    />
                  </View>

                  <View style={styles.orderSection}>
                    <Text style={styles.fieldLabel}>订阅顺序</Text>
                    <View style={styles.orderButtons}>
                      <TouchableOpacity
                        style={[
                          styles.orderButton,
                          (selectedIndex <= 0 || updating || saving) &&
                            styles.disabledButton,
                        ]}
                        disabled={selectedIndex <= 0 || updating || saving}
                        onPress={() => handleMove('up')}
                      >
                        <Ionicons name="arrow-up" size={18} color="#4A90E2" />
                        <Text style={styles.orderButtonText}>上移</Text>
                      </TouchableOpacity>

                      <TouchableOpacity
                        style={[
                          styles.orderButton,
                          (selectedIndex < 0 ||
                            selectedIndex >= subscriptions.length - 1 ||
                            updating ||
                            saving) &&
                            styles.disabledButton,
                        ]}
                        disabled={
                          selectedIndex < 0 ||
                          selectedIndex >= subscriptions.length - 1 ||
                          updating ||
                          saving
                        }
                        onPress={() => handleMove('down')}
                      >
                        <Ionicons
                          name="arrow-down"
                          size={18}
                          color="#4A90E2"
                        />
                        <Text style={styles.orderButtonText}>下移</Text>
                      </TouchableOpacity>
                    </View>
                  </View>

                  <TouchableOpacity
                    style={[
                      styles.saveButton,
                      (saving || updating) && styles.disabledButton,
                    ]}
                    disabled={saving || updating}
                    onPress={handleSave}
                  >
                    {saving ? (
                      <ActivityIndicator color="#FFF" />
                    ) : (
                      <Text style={styles.saveButtonText}>保存修改</Text>
                    )}
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={[
                      styles.deleteButton,
                      (saving || updating) && styles.disabledButton,
                    ]}
                    disabled={saving || updating}
                    onPress={handleDelete}
                  >
                    <Ionicons name="trash-outline" size={18} color="#FF6B6B" />
                    <Text style={styles.deleteButtonText}>删除此订阅</Text>
                  </TouchableOpacity>

                  {updating && (
                    <ActivityIndicator
                      style={styles.loading}
                      color="#4A90E2"
                    />
                  )}
                </ScrollView>
              )}
            </View>
          </KeyboardAvoidingView>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#F5F5F5' },
  header: {
    flexDirection: 'row',
    justifyContent: 'center',
    fontSize: 30,
    fontWeight: 'bold',
    alignItems: 'center',
    paddingTop: 60,
    paddingHorizontal: 20,
    paddingBottom: 20,
  },
  headerTitle: { fontSize: 18, fontWeight: 'bold' },
  section: { marginBottom: 25 },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    marginBottom: 10,
    alignItems: 'center',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: 'bold',
    paddingHorizontal: 20,
    marginBottom: 10,
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: 15,
    marginHorizontal: 20,
    overflow: 'hidden',
  },
  sectionActions: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerAction: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 8, paddingHorizontal: 4 },
  headerActionText: { fontSize: 13, color: '#4A90E2', fontWeight: '500' },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 15,
    paddingHorizontal: 15,
  },
  rowLeft: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  rowText: { fontSize: 16, marginLeft: 15, flexShrink: 1 },
  rowRight: { flexDirection: 'row', alignItems: 'center' },
  rowValue: { color: '#999', marginRight: 10 },
  divider: { height: 1, backgroundColor: '#F0F0F0', marginLeft: 50 },

  modalRoot: { flex: 1, justifyContent: 'flex-end' },
  modalBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.35)',
  },
  keyboardContainer: { justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: '#F5F5F5',
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    maxHeight: '88%',
    paddingBottom: Platform.OS === 'ios' ? 30 : 20,
  },
  sheetHandle: {
    width: 38,
    height: 5,
    borderRadius: 3,
    backgroundColor: '#D0D0D0',
    alignSelf: 'center',
    marginTop: 10,
    marginBottom: 8,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  sheetTitle: { fontSize: 18, fontWeight: 'bold', color: '#222' },
  sheetContent: { paddingHorizontal: 22, paddingBottom: 20 },
  fieldLabel: {
    fontSize: 14,
    color: '#555',
    fontWeight: '600',
    marginTop: 14,
    marginBottom: 8,
  },
  input: {
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: '#E5E5E5',
    backgroundColor: '#FFF',
    paddingHorizontal: 13,
    paddingVertical: 10,
    fontSize: 15,
    color: '#222',
  },
  urlInput: { minHeight: 68, textAlignVertical: 'top' },
  subscriptionStatus: {
    backgroundColor: '#F7F8FA',
    borderRadius: 12,
    padding: 12,
    marginTop: 8,
    marginBottom: 12,
    gap: 5,
  },
  statusText: { fontSize: 12, color: '#777', lineHeight: 18 },
  statusError: { fontSize: 12, color: '#D9534F', lineHeight: 18 },
  refreshButton: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#B8D5F3',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginBottom: 18,
  },
  refreshButtonText: { color: '#4A90E2', fontSize: 14, fontWeight: '600' },
  managerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 16,
    borderBottomWidth: 1,
    borderBottomColor: '#EAEAEA',
  },
  managerTextGroup: { flex: 1 },
  managerTitle: { fontSize: 15, color: '#222', fontWeight: '600' },
  managerDescription: { fontSize: 12, color: '#999', marginTop: 4 },
  orderSection: { marginTop: 4 },
  orderButtons: { flexDirection: 'row', gap: 12 },
  orderButton: {
    flex: 1,
    height: 44,
    borderRadius: 10,
    backgroundColor: '#EAF3FC',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
  },
  orderButtonText: { fontSize: 14, color: '#4A90E2', fontWeight: '600' },
  disabledButton: { opacity: 0.4 },
  saveButton: {
    height: 48,
    borderRadius: 12,
    backgroundColor: '#4A90E2',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 24,
  },
  saveButtonText: { fontSize: 16, color: '#FFF', fontWeight: '600' },
  deleteButton: {
    height: 46,
    borderRadius: 12,
    backgroundColor: '#FFF',
    borderWidth: 1,
    borderColor: '#F2DADA',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    marginTop: 12,
  },
  deleteButtonText: { fontSize: 15, color: '#FF6B6B', fontWeight: '600' },
  loading: { marginTop: 12 },
});
