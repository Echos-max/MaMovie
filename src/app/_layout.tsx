import { useState } from 'react';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import { TabBarVisibilityContext } from '@/components/app-tabs';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  const [isTabBarHidden, setIsTabBarHidden] = useState(false);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <TabBarVisibilityContext.Provider
        value={{
          isHidden: isTabBarHidden,
          setIsHidden: setIsTabBarHidden,
        }}
      >
        <StatusBar style="light" />
        <AnimatedSplashOverlay />
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: '#090B10' } }}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="player" options={{ gestureEnabled: true, animation: 'slide_from_bottom' }} />
        </Stack>
      </TabBarVisibilityContext.Provider>
    </ThemeProvider>
  );
}