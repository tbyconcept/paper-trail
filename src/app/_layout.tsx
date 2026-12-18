// Per-weight subpaths: each package's main entry require()s every weight
// (all 18 for Fraunces), and Metro would bundle every one of them.
// Courier Prime is only the letter font (Fonts.letterFont), one weight.
import { CourierPrime_400Regular } from '@expo-google-fonts/courier-prime/400Regular';
import { Fraunces_400Regular } from '@expo-google-fonts/fraunces/400Regular';
import { Fraunces_600SemiBold } from '@expo-google-fonts/fraunces/600SemiBold';
import { Fraunces_700Bold } from '@expo-google-fonts/fraunces/700Bold';
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import { useFonts } from 'expo-font';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';
import * as SplashScreen from 'expo-splash-screen';

import { Fonts, PaperColors } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth-context';

SplashScreen.preventAutoHideAsync();

// Stack headers (Settings, Shop, Add contact, Home city, a person's pigeonhole): back buttons are
// links, so they take the gold accent; titles are headings, so Fraunces.
// Header backgrounds and layout are React Navigation's defaults, unchanged.
const lightNavTheme = { ...DefaultTheme, colors: { ...DefaultTheme.colors, primary: PaperColors.gold } };
const darkNavTheme = { ...DarkTheme, colors: { ...DarkTheme.colors, primary: PaperColors.gold } };
const headerTitleStyle = { fontFamily: Fonts.display, color: PaperColors.ink };

export default function RootLayout() {
  const [fontsLoaded] = useFonts({
    Fraunces_400Regular,
    Fraunces_600SemiBold,
    Fraunces_700Bold,
    CourierPrime_400Regular,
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
    <ThemeProvider value={colorScheme === 'dark' ? darkNavTheme : lightNavTheme}>
      <Stack screenOptions={{ headerTitleStyle }}>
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
          {/* A person's pigeonhole, from the Inbox wall; the screen sets
              its own title (the person's name). */}
          <Stack.Screen name="person/[userId]" options={{ title: '' }} />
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
