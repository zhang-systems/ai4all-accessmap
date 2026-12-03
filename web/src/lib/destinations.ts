/**
 * Real destinations inside the curated regions. Names and coordinates are taken
 * from the OpenStreetMap gazetteer built by the pipeline (regions/<id>/gazetteer.json).
 */
export interface Destination {
  id: string;
  name: string;
  kind: string;
  regionId: string;
  city: string;
  lon: number;
  lat: number;
}

export const DESTINATIONS: Destination[] = [
  { id: "seattle-central-college", name: "Seattle Central College", kind: "College", regionId: "seattle-capitol-hill", city: "Seattle", lon: -122.32172, lat: 47.61616 },
  { id: "capitol-hill-library", name: "Capitol Hill Branch Library", kind: "Library", regionId: "seattle-capitol-hill", city: "Seattle", lon: -122.32233, lat: 47.62294 },
  { id: "swedish-first-hill", name: "Swedish First Hill Medical Center", kind: "Hospital", regionId: "seattle-capitol-hill", city: "Seattle", lon: -122.32226, lat: 47.60861 },
  { id: "mlk-library", name: "Martin Luther King Jr. Memorial Library", kind: "Library", regionId: "washington-dc-downtown", city: "Washington, DC", lon: -77.02477, lat: 38.89869 },
  { id: "metro-center", name: "Metro Center", kind: "Metro station", regionId: "washington-dc-downtown", city: "Washington, DC", lon: -77.02862, lat: 38.89834 },
  { id: "convention-center", name: "Walter E. Washington Convention Center", kind: "Convention centre", regionId: "washington-dc-downtown", city: "Washington, DC", lon: -77.02294, lat: 38.90514 },
  { id: "tenement-museum", name: "Lower East Side Tenement Museum", kind: "Museum", regionId: "nyc-lower-east-side", city: "New York", lon: -73.99003, lat: 40.71878 },
  { id: "chatham-square-library", name: "Chatham Square Library", kind: "Library", regionId: "nyc-lower-east-side", city: "New York", lon: -73.99631, lat: 40.7133 },
  { id: "columbus-park-nyc", name: "Columbus Park", kind: "Park", regionId: "nyc-lower-east-side", city: "New York", lon: -74.00005, lat: 40.71509 },
  { id: "columbus-main-library", name: "Columbus Metropolitan Library (Main)", kind: "Library", regionId: "columbus-downtown", city: "Columbus", lon: -82.98946, lat: 39.96125 },
  { id: "veterans-memorial", name: "National Veterans Memorial and Museum", kind: "Museum", regionId: "columbus-downtown", city: "Columbus", lon: -83.00805, lat: 39.96198 },
  { id: "rembrandthuis", name: "Rembrandthuis", kind: "Museum", regionId: "amsterdam-centrum", city: "Amsterdam", lon: 4.90125, lat: 52.36937 },
  { id: "nieuwmarkt-metro", name: "Nieuwmarkt metro station", kind: "Metro entrance", regionId: "amsterdam-centrum", city: "Amsterdam", lon: 4.90034, lat: 52.37053 },
  { id: "uva-library", name: "University of Amsterdam Library", kind: "Library", regionId: "amsterdam-centrum", city: "Amsterdam", lon: 4.89493, lat: 52.36827 },
];

export const destinationById = (id: string) => DESTINATIONS.find((d) => d.id === id);

export interface TripPreset {
  id: string;
  region: string;
  label: string;
  a: { name: string; lon: number; lat: number };
  b: { name: string; lon: number; lat: number };
}

const at = (id: string) => {
  const x = destinationById(id)!;
  return { name: x.name, lon: x.lon, lat: x.lat };
};

/** Example trips between real places (OSM gazetteer), offered when directions are empty. */
export const TRIP_PRESETS: TripPreset[] = [
  { id: "sea-library-hospital", region: "seattle-capitol-hill", label: "Capitol Hill library → First Hill hospital", a: at("capitol-hill-library"), b: at("swedish-first-hill") },
  { id: "sea-student-park", region: "seattle-capitol-hill", label: "First Hill Student Center → Thomas Street Mini Park", a: { name: "Student Center", lon: -122.318192, lat: 47.608382 }, b: { name: "Thomas Street Mini Park", lon: -122.326257, lat: 47.621033 } },
  { id: "sea-clinic-toollibrary", region: "seattle-capitol-hill", label: "First Hill clinic → Capitol Hill Tool Library", a: { name: "MTI Physical Therapy", lon: -122.316488, lat: 47.606479 }, b: { name: "Capitol Hill Tool Library", lon: -122.326112, lat: 47.614645 } },
  { id: "sea-college-hospital", region: "seattle-capitol-hill", label: "Seattle Central College → First Hill hospital", a: at("seattle-central-college"), b: at("swedish-first-hill") },
  { id: "dc-metro-convention", region: "washington-dc-downtown", label: "Metro Center → Convention Center", a: at("metro-center"), b: at("convention-center") },
  { id: "dc-library-shaw", region: "washington-dc-downtown", label: "MLK Library → Shaw Library", a: at("mlk-library"), b: { name: "Watha T. Daniel-Shaw Library", lon: -77.02248, lat: 38.91237 } },
  { id: "nyc-museum-library", region: "nyc-lower-east-side", label: "Tenement Museum → Chatham Square Library", a: at("tenement-museum"), b: at("chatham-square-library") },
  { id: "cbus-library-veterans", region: "columbus-downtown", label: "Main Library → Veterans Memorial", a: at("columbus-main-library"), b: at("veterans-memorial") },
  { id: "cbus-market-theatre", region: "columbus-downtown", label: "North Market → Southern Theatre", a: { name: "North Market", lon: -83.00433, lat: 39.9719 }, b: { name: "Southern Theatre", lon: -82.99872, lat: 39.95606 } },
  { id: "ams-uva-metro", region: "amsterdam-centrum", label: "University library → Nieuwmarkt metro", a: at("uva-library"), b: at("nieuwmarkt-metro") },
  { id: "ams-metro-rembrandt", region: "amsterdam-centrum", label: "Nieuwmarkt metro → Rembrandthuis", a: at("nieuwmarkt-metro"), b: at("rembrandthuis") },
];

/** Explorer link that opens the "last 300 metres" summary around a destination. */
export const destinationHref = (d: Destination) => `/explore?region=${d.regionId}&at=${d.lon.toFixed(5)},${d.lat.toFixed(5)}&r=300&dest=${d.id}`;
