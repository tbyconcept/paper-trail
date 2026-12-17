// Labels for the flight card's start (sender) and end (recipient) markers,
// from the viewer's point of view: whoever is looking at the card is "You".
//
// PRIVACY: these are display strings only -- a name, a @handle, or "You".
// Never put a location, city, distance or coordinate here. Recipient
// location is hidden by default (heading + ETA only), and the flight card's
// geometry is deliberately independent of where anyone is; see the
// PRIVACY note in flight-canvas-impl.tsx.

export type FlightParty = { handle: string | null; displayName: string | null };

export function partyName(party: FlightParty | null, fallback: string): string {
  if (party?.displayName) return party.displayName;
  if (party?.handle) return `@${party.handle}`;
  return fallback;
}

export function flightEndpointLabels(
  viewerIsSender: boolean,
  otherParty: FlightParty | null,
): { startLabel: string; endLabel: string } {
  return viewerIsSender
    ? { startLabel: 'You', endLabel: partyName(otherParty, 'Recipient') }
    : { startLabel: partyName(otherParty, 'Sender'), endLabel: 'You' };
}
