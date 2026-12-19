// Home city, location visibility and the per-flight view of the other
// participant. All writes go through server functions -- see
// supabase/migrations/20261217120000_home_city_and_visibility.sql and
// 20261217120100_message_routes_and_flight_view.sql. Clients can read
// only their OWN user_locations row; nobody can read anyone else's.

import type { CityResult } from '@/lib/geocoding';
import { supabase } from '@/lib/supabase';

export type LocationVisibility = 'hidden' | 'region' | 'city' | 'precise';

// Offered in Settings in part A. 'precise' arrives with part B (GPS opt-in).
export const SELECTABLE_VISIBILITIES: LocationVisibility[] = ['hidden', 'region', 'city'];

export const CITY_CHANGE_COOLDOWN_DAYS = 7;

export type HomeCity = {
  geonameId: number;
  name: string;
  region: string | null;
  country: string;
  countryCode: string;
  // When the city last changed; null until the first change (saving the
  // first city doesn't start the cooldown).
  changedAt: string | null;
};

export class CityChangeCooldownError extends Error {
  constructor() {
    super('You can change your home city once every 7 days.');
    this.name = 'CityChangeCooldownError';
  }
}

// When the city can change again, or null if no cooldown has ever started.
export function cooldownEndsAt(city: HomeCity): Date | null {
  if (city.changedAt === null) return null;
  return new Date(new Date(city.changedAt).getTime() + CITY_CHANGE_COOLDOWN_DAYS * 86_400_000);
}

export async function fetchOwnHomeCity(userId: string): Promise<HomeCity | null> {
  const { data, error } = await supabase
    .from('user_locations')
    .select('city_geoname_id, city_name, region_name, country_name, country_code, city_changed_at')
    .eq('user_id', userId)
    .maybeSingle();
  if (error) throw error;
  if (!data) return null;
  return {
    geonameId: data.city_geoname_id,
    name: data.city_name,
    region: data.region_name,
    country: data.country_name,
    countryCode: data.country_code,
    changedAt: data.city_changed_at,
  };
}

export async function setHomeCity(city: CityResult): Promise<void> {
  const { error } = await supabase.rpc('set_home_city', {
    p_geoname_id: city.geonameId,
    p_name: city.name,
    p_region: city.region,
    p_country: city.country,
    p_country_code: city.countryCode,
    p_lat: city.latitude,
    p_lon: city.longitude,
    p_timezone: city.timezone,
  });
  if (error) {
    if (error.message.includes('CITY_CHANGE_COOLDOWN')) throw new CityChangeCooldownError();
    throw error;
  }
}

export async function setLocationVisibility(visibility: LocationVisibility): Promise<void> {
  const { error } = await supabase.rpc('set_location_visibility', { p_visibility: visibility });
  if (error) throw error;
}

// What the caller may see about the OTHER participant of a message, from
// that person's current visibility (so it can change mid-flight).
export type FlightView = {
  counterpartRole: 'sender' | 'recipient';
  visibility: LocationVisibility;
  placeLabel: string | null;
  // 8-point compass: direction of travel if you sent it, direction it
  // arrives from if you received it. Null without a route.
  heading: string | null;
  distanceMiles: number | null;
  distancePrecision: 'none' | 'nearest_100' | 'nearest_10' | 'exact';
};

export async function fetchFlightView(messageId: string): Promise<FlightView> {
  const { data, error } = await supabase.rpc('get_flight_view', { p_message_id: messageId });
  if (error) throw error;
  const row = (Array.isArray(data) ? data[0] : data) as {
    counterpart_role: 'sender' | 'recipient';
    visibility: LocationVisibility;
    place_label: string | null;
    heading: string | null;
    distance_miles: number | null;
    distance_precision: FlightView['distancePrecision'];
  };
  return {
    counterpartRole: row.counterpart_role,
    visibility: row.visibility,
    placeLabel: row.place_label,
    heading: row.heading,
    distanceMiles: row.distance_miles,
    distancePrecision: row.distance_precision,
  };
}

export function formatDistance(view: Pick<FlightView, 'distanceMiles' | 'distancePrecision'>): string | null {
  const { distanceMiles: miles, distancePrecision: precision } = view;
  if (miles === null || precision === 'none') return null;
  if (precision === 'nearest_100') return miles === 0 ? 'under 50 mi' : `about ${miles.toLocaleString()} mi`;
  if (precision === 'nearest_10') return miles === 0 ? 'under 5 mi' : `about ${miles.toLocaleString()} mi`;
  return miles === 0 ? 'under 1 mi' : `${miles.toLocaleString()} mi`;
}
