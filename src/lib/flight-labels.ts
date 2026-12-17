// What the flight card shows at the route's start (sender) and end
// (recipient), from the viewer's point of view: whoever is looking at the
// card is "You"; the other person is shown according to THEIR
// location_visibility, as returned by get_flight_view().
//
// PRIVACY: labels are display strings only -- "You", a name or @handle,
// and a place name ONLY when get_flight_view() returned one (it applies
// the other person's visibility server-side). Never coordinates or
// distances. 'hidden' (and "not loaded yet") means no marker and no label
// for that person at all. The card's geometry stays independent of where
// anyone is; see the PRIVACY note in flight-canvas-impl.tsx.

import type { FlightEndpoint } from '@/components/flight-canvas';
import type { FlightView } from '@/lib/location';

export type FlightParty = { handle: string | null; displayName: string | null };

export function partyName(party: FlightParty | null, fallback: string): string {
  if (party?.displayName) return party.displayName;
  if (party?.handle) return `@${party.handle}`;
  return fallback;
}

export function flightEndpoints(
  viewerIsSender: boolean,
  otherParty: FlightParty | null,
  view: FlightView | null,
): { start: FlightEndpoint | null; end: FlightEndpoint | null } {
  const you: FlightEndpoint = { label: 'You' };
  // Until the view has loaded, treat the other person as hidden: the
  // privacy-safe default.
  const other: FlightEndpoint | null =
    view && view.visibility !== 'hidden'
      ? {
          label: partyName(otherParty, viewerIsSender ? 'Recipient' : 'Sender'),
          place: view.placeLabel,
        }
      : null;
  return viewerIsSender ? { start: you, end: other } : { start: other, end: you };
}

// One line under the card: direction, distance (if allowed), then ETA.
export function flightSummary(
  viewerIsSender: boolean,
  view: FlightView | null,
  distanceText: string | null,
): string | null {
  const parts: string[] = [];
  if (view?.heading) {
    parts.push(viewerIsSender ? `Heading ${view.heading}` : `Coming from the ${view.heading}`);
  }
  if (distanceText) parts.push(distanceText);
  return parts.length > 0 ? parts.join(' · ') : null;
}
