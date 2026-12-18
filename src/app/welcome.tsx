import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';

import { GoldButton, OnboardingFrame, TextLink } from '@/components/onboarding-ui';
import { PaperPlane } from '@/components/paper-plane';
import { ThemedText } from '@/components/themed-text';
import { PaperColors, Spacing } from '@/constants/theme';

// First-run step 1. The first screen anyone signed out sees; no Back.
export default function WelcomeScreen() {
  return (
    <OnboardingFrame>
      <View style={styles.hero}>
        <PaperPlane
          width={96}
          fill={PaperColors.cream}
          stroke={PaperColors.ink}
          style={styles.plane}
        />
        <ThemedText type="title" style={styles.title} accessibilityRole="header">
          Paper Trail
        </ThemedText>
        <ThemedText type="subtitle" style={styles.tagline}>
          Letters that fly.
        </ThemedText>
        <ThemedText themeColor="textSecondary">
          Write a message. It becomes a paper airplane. Watch it cross the map.
        </ThemedText>
      </View>

      <View style={styles.actions}>
        <GoldButton label="Get started" onPress={() => router.push('/phone')} />
        <TextLink
          label="I already have an account"
          align="center"
          onPress={() => router.push('/phone')}
        />
      </View>
    </OnboardingFrame>
  );
}

const styles = StyleSheet.create({
  hero: {
    flex: 1,
    justifyContent: 'center',
    gap: Spacing.two,
  },
  plane: {
    marginBottom: Spacing.three,
  },
  title: {
    // Fraunces 700 (ThemedText "title").
    color: PaperColors.ink,
  },
  tagline: {
    color: PaperColors.ink,
  },
  actions: {
    gap: Spacing.two,
  },
});
