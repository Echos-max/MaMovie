import { useEffect, useState } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { AppState, useColorScheme } from 'react-native';
import { TabBarVisibilityContext } from '@/components/app-tabs';
import { refreshDueSubscriptions } from '@/services/subscription-refresh';
import '@/services/script-runtimes/jvm-runtime';
import '@/services/script-runtimes/web-vod-runtime';
import '@/services/script-runtimes/catpaw-native';


export default function RootLayout() {
  const colorScheme = useColorScheme();
  const [isTabBarHidden, setIsTabBarHidden] = useState(false);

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
      <TabBarVisibilityContext.Provider
        value={{
          isHidden: isTabBarHidden,
          setIsHidden: setIsTabBarHidden,
        }}
      >
        <StatusBar style="light" />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#090B10' } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="player" options={{ gestureEnabled: true, animation: 'slide_from_bottom' }} />
        </Stack>
      </TabBarVisibilityContext.Provider>
    </ThemeProvider>
  );
}
