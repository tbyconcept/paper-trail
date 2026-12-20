// The flight log: the rows public.get_flight_log returns, and the words the
// app shows for them. Both people read the same rows, so they see the same
// lines. Story moments are seeded on the server per letter and written only
// once the plane has reached them (20261222120000_flight_story_and_progress_anchor.sql),
// so nothing here can show a moment ahead of the plane.
//
// PRIVACY: lines are fixed text. They never include a place, a coordinate or
// anything from `detail` beyond the wording variant.
//
// No imports, so node --test can load it.

export type FlightLogEventType =
  | 'departed'
  | 'landed'
  | 'tree'
  | 'bird'
  | 'thermal'
  | 'wind'
  | 'rain'
  | 'storm';

export type FlightLogRow = {
  id: string;
  event_type: FlightLogEventType;
  progress_at_trigger: number | null;
  occurred_at: string;
  detail: { variant?: number } | null;
  is_real_weather: boolean;
};

// Story moments the map marks along the route.
export type StoryMarkerType = 'tree' | 'bird' | 'thermal' | 'wind' | 'rain';
export const STORY_MARKER_TYPES: readonly StoryMarkerType[] = [
  'tree',
  'bird',
  'wind',
  'rain',
  'thermal',
];

export type StoryMarker = { id: string; type: StoryMarkerType; at: number };

// Three wordings per moment; the server picks one per letter (detail.variant).
// Wind and rain are Express-only stylized moments here: on Standard they come
// only from real weather (step 9, PR 2). Nothing claims a change of speed.
const STORY_LINES: Record<StoryMarkerType, readonly [string, string, string]> = {
  tree: [
    'Grazed a tree line on the way up',
    'Skimmed the treetops on the climb',
    'Cleared a row of poplars, just',
  ],
  bird: [
    'Startled a flock of birds',
    'Flew alongside a curious gull for a while',
    'Swerved around a pair of swallows',
  ],
  thermal: ['Caught a warm updraft', 'Rode a column of warm air', 'Lifted on a rising thermal'],
  wind: [
    'Caught in a crosswind, correcting course',
    'Buffeted by a gusty crosswind',
    'Leaned into a sudden gust',
  ],
  rain: [
    'Flew through a passing shower',
    'Ducked through a light drizzle',
    'Dodged the edge of a rain cloud',
  ],
};

export function isStoryMarkerType(type: string): type is StoryMarkerType {
  return (STORY_MARKER_TYPES as readonly string[]).includes(type);
}

export function flightLogLine(row: Pick<FlightLogRow, 'event_type' | 'detail'>): string {
  if (row.event_type === 'departed') return 'Departed';
  if (row.event_type === 'landed') return 'Landed';
  if (isStoryMarkerType(row.event_type)) {
    const variant = row.detail?.variant;
    const index = variant === 2 || variant === 3 ? variant - 1 : 0;
    return STORY_LINES[row.event_type][index];
  }
  // 'storm' (real weather) arrives with PR 2.
  return 'Rough weather';
}

// Map markers: story moments only, at the progress the plane passed them.
export function storyMarkers(rows: readonly FlightLogRow[]): StoryMarker[] {
  const markers: StoryMarker[] = [];
  for (const row of rows) {
    if (isStoryMarkerType(row.event_type) && row.progress_at_trigger !== null) {
      markers.push({
        id: row.id,
        type: row.event_type,
        at: Math.max(0, Math.min(1, row.progress_at_trigger)),
      });
    }
  }
  return markers.sort((a, b) => a.at - b.at);
}

// Which marker kinds the legend lists: only those on this flight, in a fixed order.
export function legendTypes(markers: readonly StoryMarker[]): StoryMarkerType[] {
  const present = new Set(markers.map((marker) => marker.type));
  return STORY_MARKER_TYPES.filter((type) => present.has(type));
}

export const LEGEND_LABELS: Record<StoryMarkerType, string> = {
  tree: 'Trees',
  bird: 'Birds',
  wind: 'Crosswind',
  rain: 'Rain',
  thermal: 'Updraft',
};

// How often Tracking re-reads the letter and its log while it flies.
export function flightLogRefreshMs(
  deliveryMode: 'standard' | 'express',
  landed: boolean,
): number | null {
  if (landed) return null;
  return deliveryMode === 'express' ? 5_000 : 30_000;
}
