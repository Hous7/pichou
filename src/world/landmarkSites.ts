import { valleyCenter } from './valley';

export type LandmarkId =
  | 'basilica'
  | 'kasbah'
  | 'bouMakhlouf'
  | 'baths'
  | 'dyr'
  | 'althiburos'
  | 'jugurtha';

export interface LandmarkSite {
  id: LandmarkId;
  name: string;
  /** Short line shown when the pilot reaches the landmark. */
  blurb: string;
  x: number;
  z: number;
  /** Building rotation about Y. */
  rotation: number;
  /** Radius of flattened ground, and the radius at which it blends into natural terrain. */
  pad: number;
  falloff: number;
  /** Metres the pad is lifted above natural ground. */
  raise: number;
  /** Horizontal distance that counts as a visit. */
  visitRadius: number;
}

/** Places a site relative to the valley axis: `along` metres down the route, `side` metres to the right. */
const onRoute = (along: number, side: number) => ({ x: valleyCenter(-along) + side, z: -along });

/**
 * Real places in the Le Kef governorate, compressed onto one flyable route.
 * Jugurtha's Table is really about 70 km from the city.
 */
export const LANDMARK_SITES: readonly LandmarkSite[] = [
  {
    id: 'basilica',
    name: 'Basilica of Dar El Kous',
    blurb: 'Early Christian basilica with a ribbed apse',
    ...onRoute(1150, -330),
    rotation: 0.5,
    pad: 60,
    falloff: 190,
    raise: 14,
    visitRadius: 330,
  },
  {
    id: 'kasbah',
    name: 'Kasbah of Le Kef',
    blurb: 'Twin forts on the spur above the old city',
    ...onRoute(1900, 420),
    rotation: -0.28,
    pad: 105,
    falloff: 330,
    raise: 72,
    visitRadius: 380,
  },
  {
    id: 'bouMakhlouf',
    name: 'Sidi Bou Makhlouf',
    blurb: 'Ribbed domes and an octagonal minaret',
    ...onRoute(2230, 330),
    rotation: 0.25,
    pad: 42,
    falloff: 120,
    raise: 16,
    visitRadius: 300,
  },
  {
    id: 'baths',
    name: 'Roman Baths of Ras El Ain',
    blurb: 'Bath halls fed by the spring of Sicca Veneria',
    ...onRoute(2650, -260),
    rotation: -0.35,
    pad: 60,
    falloff: 170,
    raise: 6,
    visitRadius: 330,
  },
  {
    id: 'dyr',
    name: 'Jebel Dyr',
    blurb: 'Limestone plateau standing over the city',
    ...onRoute(3500, 1500),
    rotation: 0.3,
    pad: 0,
    falloff: 0,
    raise: 0,
    visitRadius: 700,
  },
  {
    id: 'althiburos',
    name: 'Ruins of Althiburos',
    blurb: 'Capitol, arch and theatre of a Numidian town',
    ...onRoute(4350, -300),
    rotation: 0.2,
    pad: 85,
    falloff: 220,
    raise: 9,
    visitRadius: 360,
  },
  {
    id: 'jugurtha',
    name: "Jugurtha's Table",
    blurb: 'The flat-topped fortress mountain of the Numidian king',
    ...onRoute(6100, 760),
    rotation: 0,
    pad: 0,
    falloff: 0,
    raise: 0,
    visitRadius: 800,
  },
];

export const siteById = (id: LandmarkId): LandmarkSite => LANDMARK_SITES.find((s) => s.id === id)!;
