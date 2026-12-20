// The flight log: the rows public.get_flight_log returns, and the words the
// app shows for them. Both people read the same rows, so they see the same
// lines. Story moments are seeded on the server per letter and written only
// once the plane has reached them (20261222120000_flight_story_and_progress_anchor.sql),
// so nothing here can show a moment ahead of the plane.
//
// Real weather (step 9, PR 2) arrives as wind / rain / storm rows with
// is_real_weather = true and detail {severity, delay_min}: "Strong headwinds,
// about 45 min slower". The server only ever slows a Standard flight.
//
// PRIVACY: lines are fixed text. They never include a place, a coordinate or
// anything from `detail` beyond the wording variant, the severity and the
// minutes.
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

export type WeatherSeverity = 'light' | 'moderate' | 'strong';
export type WeatherCondition = 'wind' | 'rain' | 'storm';

export type FlightLogRow = {
  id: string;
  event_type: FlightLogEventType;
  progress_at_trigger: number | null;
  occurred_at: string;
  // Story moments: {variant}. Real weather: {severity, delay_min}.
  detail: { variant?: number; severity?: WeatherSeverity; delay_min?: number } | null;
  is_real_weather: boolean;
};

// Moments the map marks along the route: story moments, plus real weather
// (a headwind or storm diamond; real rain shares the rain dot).
export type StoryMarkerType = 'tree' | 'bird' | 'thermal' | 'wind' | 'rain' | 'headwind' | 'storm';
export const STORY_MARKER_TYPES: readonly StoryMarkerType[] = [
  'tree',
  'bird',
  'wind',
  'headwind',
  'rain',
  'storm',
  'thermal',
];
const STORY_ONLY_TYPES: readonly string[] = ['tree', 'bird', 'thermal', 'wind', 'rain'];
type StoryOnlyType = 'tree' | 'bird' | 'thermal' | 'wind' | 'rain';

export type StoryMarker = { id: string; type: StoryMarkerType; at: number };

// Three wordings per moment; the server picks one per letter (detail.variant).
// Wind and rain are Express-only stylized moments here: on Standard they come
// only from real weather (step 9, PR 2). Nothing claims a change of speed.
const STORY_LINES: Record<StoryOnlyType, readonly [string, string, string]> = {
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

function isStoryOnlyType(type: string): type is StoryOnlyType {
  return STORY_ONLY_TYPES.includes(type);
}

const WEATHER_PHRASES: Record<WeatherCondition, Record<WeatherSeverity, string>> = {
  wind: { light: 'Light headwinds', moderate: 'Moderate headwinds', strong: 'Strong headwinds' },
  rain: { light: 'Light rain', moderate: 'Steady rain', strong: 'Heavy rain' },
  storm: {
    light: 'Scattered thunderstorms',
    moderate: 'Thunderstorms',
    strong: 'Severe thunderstorms',
  },
};

export function isRealWeatherRow(
  row: Pick<FlightLogRow, 'event_type' | 'is_real_weather'>,
): boolean {
  return (
    row.is_real_weather === true &&
    (row.event_type === 'wind' || row.event_type === 'rain' || row.event_type === 'storm')
  );
}

// "45 min", "1 h", "1 h 30 min".
export function formatDelayMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

// Condition + severity + minutes: "Strong headwinds, about 45 min slower".
export function realWeatherLine(
  condition: WeatherCondition,
  detail: FlightLogRow['detail'],
): string {
  const severity: WeatherSeverity =
    detail?.severity === 'light' || detail?.severity === 'strong' ? detail.severity : 'moderate';
  const phrase = WEATHER_PHRASES[condition][severity];
  const minutes = detail?.delay_min;
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 1) {
    return `${phrase}, a little slower`;
  }
  return `${phrase}, about ${formatDelayMinutes(Math.round(minutes))} slower`;
}

export function flightLogLine(
  row: Pick<FlightLogRow, 'event_type' | 'detail'> & { is_real_weather?: boolean },
): string {
  if (row.event_type === 'departed') return 'Departed';
  if (row.event_type === 'landed') return 'Landed';
  if (
    row.is_real_weather === true &&
    (row.event_type === 'wind' || row.event_type === 'rain' || row.event_type === 'storm')
  ) {
    return realWeatherLine(row.event_type, row.detail);
  }
  if (isStoryOnlyType(row.event_type)) {
    const variant = row.detail?.variant;
    const index = variant === 2 || variant === 3 ? variant - 1 : 0;
    return STORY_LINES[row.event_type][index];
  }
  return 'Rough weather';
}

// Whether the server has slowed this flight for real weather.
export function hasRealWeather(rows: readonly FlightLogRow[] | null): boolean {
  return !!rows && rows.some(isRealWeatherRow);
}

// Map markers: moments the plane has passed, at the progress it passed them.
export function storyMarkers(rows: readonly FlightLogRow[]): StoryMarker[] {
  const markers: StoryMarker[] = [];
  for (const row of rows) {
    if (row.progress_at_trigger === null) continue;
    let type: StoryMarkerType | null = null;
    if (isRealWeatherRow(row)) {
      type = row.event_type === 'wind' ? 'headwind' : row.event_type === 'storm' ? 'storm' : 'rain';
    } else if (!row.is_real_weather && isStoryOnlyType(row.event_type)) {
      type = row.event_type;
    }
    if (type) {
      markers.push({ id: row.id, type, at: Math.max(0, Math.min(1, row.progress_at_trigger)) });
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
  headwind: 'Headwinds',
  storm: 'Thunderstorms',
};

// The ETA line's note once real weather has slowed the flight.
export const SLOWED_BY_WEATHER = 'slowed by weather';

// How often Tracking re-reads the letter and its log while it flies.
export function flightLogRefreshMs(
  deliveryMode: 'standard' | 'express',
  landed: boolean,
): number | null {
  if (landed) return null;
  return deliveryMode === 'express' ? 5_000 : 30_000;
}
