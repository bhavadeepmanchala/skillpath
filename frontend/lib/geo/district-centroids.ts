/**
 * Approximate district centres derived from geoBoundaries IND-ADM2 polygon centroids (ODbL)
 * and cross-checked against Data{Meet} 2011 districts.
 *
 * Keys use the exact district name and state string seeded by the backend (DistrictCatalog.java).
 * Dots are never nudged from these coordinates.
 */

export interface DistrictCentroid {
  name: string
  state: string
  lat: number
  lon: number
}

export const DISTRICT_CENTROIDS: readonly DistrictCentroid[] = [
  // Karnataka (4)
  { name: "Bengaluru Urban", state: "Karnataka", lat: 12.9491, lon: 77.5829 },
  { name: "Mysuru", state: "Karnataka", lat: 12.2039, lon: 76.4453 },
  { name: "Dharwad", state: "Karnataka", lat: 15.39, lon: 75.1588 },
  { name: "Dakshina Kannada", state: "Karnataka", lat: 12.8676, lon: 75.2515 },

  // Maharashtra (4)
  { name: "Pune", state: "Maharashtra", lat: 18.5717, lon: 74.07 },
  { name: "Nagpur", state: "Maharashtra", lat: 21.1769, lon: 79.088 },
  { name: "Nashik", state: "Maharashtra", lat: 20.2597, lon: 74.0726 },
  { name: "Gadchiroli", state: "Maharashtra", lat: 19.7855, lon: 80.2413 },

  // Tamil Nadu (3)
  { name: "Chennai", state: "Tamil Nadu", lat: 13.0634, lon: 80.2439 },
  { name: "Coimbatore", state: "Tamil Nadu", lat: 10.8776, lon: 76.9781 },
  { name: "Madurai", state: "Tamil Nadu", lat: 9.9211, lon: 78.0076 },

  // Telangana (3)
  { name: "Hyderabad", state: "Telangana", lat: 17.3898, lon: 78.4699 },
  { name: "Warangal", state: "Telangana", lat: 17.9551, lon: 79.7988 },
  { name: "Medchal-Malkajgiri", state: "Telangana", lat: 17.5467, lon: 78.5613 },

  // Gujarat (3)
  { name: "Ahmedabad", state: "Gujarat", lat: 22.7821, lon: 72.2453 },
  { name: "Surat", state: "Gujarat", lat: 21.2622, lon: 73.0694 },
  { name: "Vadodara", state: "Gujarat", lat: 22.2454, lon: 73.2327 },

  // Uttar Pradesh (3)
  { name: "Gautam Buddha Nagar", state: "Uttar Pradesh", lat: 28.4014, lon: 77.535 },
  { name: "Lucknow", state: "Uttar Pradesh", lat: 26.8416, lon: 80.907 },
  { name: "Varanasi", state: "Uttar Pradesh", lat: 25.3887, lon: 82.9177 },

  // Rajasthan (3)
  { name: "Jaipur", state: "Rajasthan", lat: 26.9794, lon: 75.7258 },
  { name: "Jodhpur", state: "Rajasthan", lat: 26.7509, lon: 72.7893 },
  { name: "Udaipur", state: "Rajasthan", lat: 24.4134, lon: 73.7064 },

  // Madhya Pradesh (3)
  { name: "Indore", state: "Madhya Pradesh", lat: 22.7085, lon: 75.7855 },
  { name: "Bhopal", state: "Madhya Pradesh", lat: 23.4677, lon: 77.393 },
  { name: "Jabalpur", state: "Madhya Pradesh", lat: 23.2319, lon: 79.978 },

  // Kerala (3)
  { name: "Ernakulam", state: "Kerala", lat: 10.0841, lon: 76.5463 },
  { name: "Thiruvananthapuram", state: "Kerala", lat: 8.6086, lon: 77.0125 },
  { name: "Kozhikode", state: "Kerala", lat: 11.4843, lon: 75.8344 },

  // West Bengal (2)
  { name: "Kolkata", state: "West Bengal", lat: 22.5558, lon: 88.3552 },
  { name: "North 24 Parganas", state: "West Bengal", lat: 22.7301, lon: 88.7258 },

  // Haryana (2)
  { name: "Gurugram", state: "Haryana", lat: 28.3702, lon: 76.9402 },
  { name: "Faridabad", state: "Haryana", lat: 28.3511, lon: 77.3452 },

  // Bihar (2)
  { name: "Patna", state: "Bihar", lat: 25.4573, lon: 85.2278 },
  { name: "Araria", state: "Bihar", lat: 26.1902, lon: 87.3532 },

  // Jharkhand (1)
  { name: "Ranchi", state: "Jharkhand", lat: 23.3266, lon: 85.3742 },

  // Odisha (2)
  { name: "Khordha", state: "Odisha", lat: 20.0974, lon: 85.5195 },
  { name: "Koraput", state: "Odisha", lat: 18.8148, lon: 82.721 },

  // Assam (1)
  { name: "Kamrup Metropolitan", state: "Assam", lat: 26.0975, lon: 91.8445 },

  // Andhra Pradesh (1)
  { name: "Visakhapatnam", state: "Andhra Pradesh", lat: 17.8928, lon: 82.6924 },
] as const

/**
 * Mapping from backend state strings (16 monitored states) to ST_NM in india-states.topo.json.
 */
export const BACKEND_STATE_TO_TOPO_NAME: Readonly<Record<string, string>> = {
  "Andhra Pradesh": "Andhra Pradesh",
  Assam: "Assam",
  Bihar: "Bihar",
  Gujarat: "Gujarat",
  Haryana: "Haryana",
  Jharkhand: "Jharkhand",
  Karnataka: "Karnataka",
  Kerala: "Kerala",
  "Madhya Pradesh": "Madhya Pradesh",
  Maharashtra: "Maharashtra",
  Odisha: "Odisha",
  Rajasthan: "Rajasthan",
  "Tamil Nadu": "Tamil Nadu",
  Telangana: "Telangana",
  "Uttar Pradesh": "Uttar Pradesh",
  "West Bengal": "West Bengal",
}

const CENTROID_BY_KEY = new Map<string, DistrictCentroid>(
  DISTRICT_CENTROIDS.map((entry) => [
    `${entry.name.trim().toLowerCase()}::${entry.state.trim().toLowerCase()}`,
    entry,
  ])
)

export function findDistrictCentroid(
  districtName: string,
  stateName: string
): DistrictCentroid | null {
  if (!districtName || !stateName) return null
  const key = `${districtName.trim().toLowerCase()}::${stateName.trim().toLowerCase()}`
  return CENTROID_BY_KEY.get(key) ?? null
}

export function resolveTopoStateName(backendState: string): string | null {
  if (!backendState) return null
  return BACKEND_STATE_TO_TOPO_NAME[backendState] ?? null
}
