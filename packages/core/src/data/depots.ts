import type { Depot, Vehicle } from '../types/index';

/**
 * District relief depots, located at each district headquarters (OpenStreetMap place nodes; see data/regions.ts).
 * Depot names, vehicles and capacities are demo configuration, not real facilities.
 */
export const DEPOTS: Depot[] = [
  { id: 'dp-guwahati', name: 'Guwahati District Depot', code: 'GHY', coordinates: [26.1806, 91.7539], region: 'Kamrup Metropolitan' },
  { id: 'dp-dibrugarh', name: 'Dibrugarh District Depot', code: 'DBR', coordinates: [27.4845, 94.9019], region: 'Dibrugarh' },
  { id: 'dp-dhemaji', name: 'Dhemaji District Depot', code: 'DHM', coordinates: [27.4764, 94.563], region: 'Dhemaji' },
  { id: 'dp-barpeta', name: 'Barpeta District Depot', code: 'BPT', coordinates: [26.3258, 91.0076], region: 'Barpeta' },
];

export const VEHICLES: Vehicle[] = [
  { id: 'v-01', callsign: 'AEG-T01', type: 'Heavy truck', capacityNote: 'Up to 8 t', capacityKg: 8000, mode: 'road', speedFactor: 0.9, homeDepotId: 'dp-dhemaji' },
  { id: 'v-02', callsign: 'AEG-T02', type: 'Heavy truck', capacityNote: 'Up to 8 t', capacityKg: 8000, mode: 'road', speedFactor: 0.9, homeDepotId: 'dp-guwahati' },
  { id: 'v-03', callsign: 'AEG-L03', type: 'Light truck', capacityNote: 'Up to 3 t', capacityKg: 3000, mode: 'road', speedFactor: 1, homeDepotId: 'dp-barpeta' },
  { id: 'v-04', callsign: 'AEG-L04', type: 'Light truck', capacityNote: 'Up to 3 t', capacityKg: 3000, mode: 'road', speedFactor: 1, homeDepotId: 'dp-barpeta' },
  { id: 'v-05', callsign: 'AEG-X05', type: '4x4 utility', capacityNote: 'Up to 1.2 t, unpaved routes', capacityKg: 1200, mode: 'road', speedFactor: 1.15, homeDepotId: 'dp-dibrugarh' },
  { id: 'v-06', callsign: 'AEG-X06', type: '4x4 utility', capacityNote: 'Up to 1.2 t, unpaved routes', capacityKg: 1200, mode: 'road', speedFactor: 1.15, homeDepotId: 'dp-dibrugarh' },
  { id: 'v-07', callsign: 'AEG-D07', type: 'Cargo drone', capacityNote: 'Up to 40 kg, medicines', capacityKg: 40, mode: 'air', speedFactor: 1, homeDepotId: 'dp-dhemaji' },
  { id: 'v-08', callsign: 'AEG-H08', type: 'Helicopter', capacityNote: 'Up to 1.5 t, emergency only', capacityKg: 1500, mode: 'air', speedFactor: 1, homeDepotId: 'dp-guwahati' },
];
