import { Redirect } from 'expo-router';

import { useAuth } from '@/lib/auth-context';
import { useOnboarding } from '@/lib/onboarding';
import { resumeStep } from '@/lib/onboarding-core';

// Where a signed-in user lands when onboarding opens (the root layout lists
// this screen first in the onboarding group): the first unfinished step.
// A dry-run replay always starts at name and handle.
export default function OnboardingResume() {
  const { profile } = useAuth();
  const { mode } = useOnboarding();

  const step =
    mode === 'replay'
      ? 'profile'
      : resumeStep(
          profile && {
            handle: profile.handle,
            displayName: profile.display_name,
            hasHomeCity: profile.homeCity !== null,
          },
        );

  if (step === 'city') return <Redirect href="/onboarding/city" />;
  if (step === 'done') return <Redirect href="/onboarding/first-flight" />;
  return <Redirect href="/onboarding/profile" />;
}
