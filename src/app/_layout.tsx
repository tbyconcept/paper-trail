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

import { backPillOptions, noBackPillOnIOSModal } from '@/components/back-pill';
import { Fonts, PaperColors } from '@/constants/theme';
import { AuthProvider, useAuth } from '@/lib/auth-context';
import { OnboardingProvider, useOnboarding } from '@/lib/onboarding';
import { isProfileComplete } from '@/lib/onboarding-core';

SplashScreen.preventAutoHideAsync();

// Stack headers (Settings, Shop, Add contact, Home city, a person's pigeonhole): back buttons are
// links, so they take the gold accent; titles are headings, so Fraunces.
// Header backgrounds and layout are React Navigation's defaults, unchanged.
//
// iOS 26+ (Liquid Glass): Expo Router's native stack makes the header
// transparent by default (headerTransparent defaults to { ios: true }), so a
// screen's content is laid out from the top of the screen, UNDER the header.
// - Screens whose content is a ScrollView at the top (Settings, a person's
//   pigeonhole) keep the glass header and set
//   contentInsetAdjustmentBehavior="automatic" on that ScrollView, so iOS
//   insets the content below the header.
// - Screens with fixed (non-scrolling) content at the top (Add contact, Shop,
//   Home city) opt out with headerTransparent: false, so they are laid out
//   below an opaque header.
// Back button: the gold "Back" pill from components/back-pill.tsx, for
// every pushed screen (backPillOptions; it also keeps headerBackTitle
// "Back" so no system label ever shows a route name like "(tabs)").
const lightNavTheme = {
  ...DefaultTheme,
  colors: { ...DefaultTheme.colors, primary: PaperColors.gold },
};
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
      <OnboardingProvider>
        <RootLayoutNav />
      </OnboardingProvider>
    </AuthProvider>
  );
}

function RootLayoutNav() {
  const colorScheme = useColorScheme();
  const { session, profile, loading } = useAuth();
  const { mode } = useOnboarding();

  useEffect(() => {
    if (!loading) {
      SplashScreen.hideAsync();
    }
  }, [loading]);

  // Missing a handle, display name or home city: onboarding. The steps that
  // save switch the mode to 'live' first, so the flow stays open through the
  // optional practice plane once the profile is complete; a complete
  // profile on a fresh start never sees it.
  const complete = isProfileComplete(
    profile && {
      handle: profile.handle,
      displayName: profile.display_name,
      hasHomeCity: profile.homeCity !== null,
    },
  );

  if (loading) {
    return null;
  }

  const onboarding = !!session && (!complete || mode !== 'off');
  // DEV-ONLY(onboarding-replay): the signed-out steps, replayed signed in.
  const replay = !!session && mode === 'replay';

  return (
    <ThemeProvider value={colorScheme === 'dark' ? darkNavTheme : lightNavTheme}>
      {/* When the current screen's guard closes, redirectTo picks where to
          go (without it, Expo Router falls back to the navigator's anchor):
          signed out -> welcome, incomplete -> onboarding, else the tabs. */}
      <Stack screenOptions={{ headerTitleStyle, ...backPillOptions }}>
        <Stack.Protected
          guard={!!session && complete}
          redirectTo={session ? 'onboarding/index' : 'welcome'}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
          <Stack.Screen name="compose/[contactId]" options={{ headerShown: false }} />
          <Stack.Screen name="tracking/[messageId]" options={{ headerShown: false }} />
          <Stack.Screen
            name="contacts/add"
            options={{
              presentation: 'modal',
              title: 'Add contact',
              headerTransparent: false,
              ...noBackPillOnIOSModal,
            }}
          />
          <Stack.Screen
            name="paywall"
            options={{
              presentation: 'modal',
              title: 'Shop',
              headerTransparent: false,
              ...noBackPillOnIOSModal,
            }}
          />
          <Stack.Screen name="settings/index" options={{ title: 'Settings' }} />
          <Stack.Screen
            name="settings/city"
            options={{ title: 'Home city', headerTransparent: false }}
          />
          <Stack.Screen name="settings/blocked" options={{ title: 'Blocked people' }} />
          <Stack.Screen name="settings/delete-account" options={{ title: 'Delete account' }} />
          <Stack.Screen
            name="settings/name"
            options={{ title: 'Edit name', headerTransparent: false }}
          />
          {/* A person's pigeonhole, from the Inbox wall; the screen sets
              its own title (the person's name). */}
          <Stack.Screen name="person/[userId]" options={{ title: '' }} />
        </Stack.Protected>

        {/* First run, signed out: welcome, phone, code. */}
        <Stack.Protected
          guard={!session || replay}
          redirectTo={complete ? '(tabs)' : 'onboarding/index'}>
          <Stack.Screen name="welcome" options={{ headerShown: false }} />
          <Stack.Screen name="phone" options={{ headerShown: false }} />
          <Stack.Screen name="verify" options={{ headerShown: false }} />
        </Stack.Protected>

        {/* First run, signed in: name and handle, home city, first flight.
            The index screen sends them to the first unfinished step. */}
        <Stack.Protected guard={onboarding} redirectTo={session ? '(tabs)' : 'welcome'}>
          <Stack.Screen name="onboarding/index" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding/profile" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding/city" options={{ headerShown: false }} />
          <Stack.Screen name="onboarding/first-flight" options={{ headerShown: false }} />
        </Stack.Protected>
      </Stack>
    </ThemeProvider>
  );
}
