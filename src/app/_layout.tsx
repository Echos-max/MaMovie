import { useEffect } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider, usePathname } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppState, Platform, useColorScheme } from 'react-native';
import { ui } from '@/constants/interface';
import { refreshDueSubscriptions } from '@/services/subscription-refresh';
import '@/services/script-runtimes/jvm-runtime';
import '@/services/script-runtimes/web-vod-runtime';
import '@/services/script-runtimes/catpaw-native';


export default function RootLayout() {
  const colorScheme = useColorScheme();
  const pathname = usePathname();

  useEffect(() => {
    const update = (launch: boolean) => {
      void refreshDueSubscriptions(launch).catch(() => console.warn('无法读取订阅自动刷新设置。'));
    };
    update(true);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') update(false);
    });
    return () => listener.remove();
  }, []);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <StatusBar style="auto" />
      <Stack screenOptions={{ headerBackButtonDisplayMode: 'minimal', headerTransparent: false,
        contentStyle: { backgroundColor: ui.page } }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false, statusBarStyle: pathname === '/' ? 'light' : 'auto' }} />
        <Stack.Screen name="detail" options={{ headerShown: false, statusBarStyle: 'light', contentStyle: { backgroundColor: '#000' } }} />
        <Stack.Screen name="player" options={{ headerShown: false, gestureEnabled: false, animation: 'slide_from_bottom', contentStyle: { backgroundColor: '#000' } }} />
        <Stack.Screen name="history" options={{ title: '观看历史' }} />
        <Stack.Screen name="add-subscription" options={{ title: '添加订阅', presentation: Platform.OS === 'ios' ? 'modal' : 'card' }} />
        <Stack.Screen name="source-diagnostics" options={{ title: '影视源运行诊断' }} />
        <Stack.Screen name="advanced-source-diagnostics" options={{ title: '影视源与扩展' }} />
        <Stack.Screen name="extensions" options={{ title: '适配器扩展包与网关' }} />
        <Stack.Screen name="quickjs-diagnostics" options={{ title: 'QuickJS 运行诊断' }} />
        <Stack.Screen name="cpython-diagnostics" options={{ title: 'CPython 运行诊断' }} />
      </Stack>
    </ThemeProvider>
  );
}
