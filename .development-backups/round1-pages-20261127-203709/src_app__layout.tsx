
import { useState } from 'react';
import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs, {
    TabBarVisibilityContext,
} from '@/components/app-tabs';

SplashScreen.preventAutoHideAsync();

export default function TabLayout() {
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
                <AnimatedSplashOverlay />
                <AppTabs />
            </TabBarVisibilityContext.Provider>
        </ThemeProvider>
    );
}
