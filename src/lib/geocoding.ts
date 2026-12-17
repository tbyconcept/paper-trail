// City search via Open-Meteo's geocoding API (GeoNames data). The ONE place
// that talks to it -- keep it that way.
//
// Licensing: Open-Meteo's free API is for non-commercial use only (fewer
// than 10,000 calls/day). Before Paper Trail sells anything, move this
// behind a Supabase Edge Function that holds a commercial API key -- never
// ship a key in the app bundle. Attribution is required: CityPicker shows
// GEOCODING_CREDIT.
//
// Privacy: only the typed search text (and the device language) is sent to
// Open-Meteo, from the device. The chosen city is saved through
// set_home_city (src/lib/location.ts).

const GEOCODING_BASE_URL = 'https://geocoding-api.open-meteo.com/v1';

export const GEOCODING_CREDIT = {
  text: 'Place search by Open-Meteo.com · data © GeoNames (CC BY 4.0)',
  url: 'https://open-meteo.com/',
};

export const MIN_QUERY_LENGTH = 2;

export type CityResult = {
  geonameId: number;
  name: string;
  region: string | null;
  country: string;
  countryCode: string;
  latitude: number;
  longitude: number;
  timezone: string | null;
};

// Subset of Open-Meteo's search result (openapi/geocoding.yml in
// github.com/open-meteo/geocoding-api). Everything but id/name/lat/lon may
// be missing.
type RawResult = {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  feature_code?: string;
  country_code?: string;
  country?: string;
  admin1?: string;
  timezone?: string;
};

function deviceLanguage(): string {
  try {
    const locale = Intl.DateTimeFormat().resolvedOptions().locale;
    const lang = locale.split('-')[0]?.toLowerCase();
    return lang && /^[a-z]{2}$/.test(lang) ? lang : 'en';
  } catch {
    return 'en';
  }
}

export async function searchCities(query: string, signal?: AbortSignal): Promise<CityResult[]> {
  const name = query.trim();
  if (name.length < MIN_QUERY_LENGTH) return [];

  const params = new URLSearchParams({
    name,
    count: '10',
    language: deviceLanguage(),
    format: 'json',
  });
  const response = await fetch(`${GEOCODING_BASE_URL}/search?${params.toString()}`, { signal });
  if (!response.ok) {
    throw new Error(`City search failed (${response.status})`);
  }
  const body = (await response.json()) as { results?: RawResult[] };

  return (body.results ?? [])
    .filter(
      (r) =>
        // Populated places only (PPL, PPLA, PPLC, ...), not regions,
        // airports or mountains -- and we need a country to label it.
        (r.feature_code ?? '').startsWith('PPL') &&
        !!r.country &&
        !!r.country_code &&
        Number.isFinite(r.latitude) &&
        Number.isFinite(r.longitude),
    )
    .map((r) => ({
      geonameId: r.id,
      name: r.name,
      region: r.admin1 ?? null,
      country: r.country as string,
      countryCode: (r.country_code as string).toUpperCase(),
      latitude: r.latitude,
      longitude: r.longitude,
      timezone: r.timezone ?? null,
    }));
}

export function formatCityLine(city: { name: string; region: string | null; country: string }): string {
  return [city.name, city.region, city.country].filter(Boolean).join(', ');
}
