import { CourierPrime_400Regular, CourierPrime_700Bold } from '@expo-google-fonts/courier-prime';
import { SpecialElite_400Regular } from '@expo-google-fonts/special-elite';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';

import { AuthProvider, useAuth } from '@/lib/auth-context';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    SpecialElite_400Regular,
    CourierPrime_400Regular,
    CourierPrime_700Bold,
  });

  if (!fontsLoaded) {
    return null;
  }

  return (
    <AuthProvider>
      <RootLayoutNav />
    </AuthProvider>
  );
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  const { session, profile, loading } = useAuth();

  useEffect(() => {
    if (!loading) {
      SplashScreen.hideAsync();
    }
  }, [loading]);

  if (loading) {
    return null;
  }

  const hasHandle = !!profile?.handle;
  const hasHomeCity = !!profile?.homeCity;

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <Stack>
        <Stack.Protected guard={!!session && hasHandle && hasHomeCity}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="compose/[contactId]" options={{ headerShown: false }} />
          <Stack.Screen name="tracking/[messageId]" options={{ headerShown: false }} />
          <Stack.Screen
            name="contacts/add"
            options={{ presentation: 'modal', title: 'Add contact' }}
          />
          <Stack.Screen name="paywall" options={{ presentation: 'modal', title: 'Shop' }} />
          <Stack.Screen name="settings/index" options={{ title: 'Settings' }} />
          <Stack.Screen name="settings/city" options={{ title: 'Home city' }} />
        </Stack.Protected>

        <Stack.Protected guard={!session}>
          <Stack.Screen name="phone" options={{ headerShown: false }} />
          <Stack.Screen name="verify" options={{ headerShown: false }} />
        </Stack.Protected>

        <Stack.Protected guard={!!session && !hasHandle}>
          <Stack.Screen name="handle" options={{ headerShown: false }} />
        </Stack.Protected>

        {/* After the handle: every user needs a home city, including
            accounts created before location existed. No skip. */}
        <Stack.Protected guard={!!session && hasHandle && !hasHomeCity}>
          <Stack.Screen name="home-city" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}
