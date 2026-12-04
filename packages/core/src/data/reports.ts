import type { Evidence, FieldReport, Priority, ReportCategory, ReportPayload, ReportStatus, ResourceKey } from '../types/index';
import { hoursAgo } from '../utils/dates';

/** Simulated field reports for the demo (fictional events at real localities). Confidence values are illustrative. */
interface Seed {
  n: number;
  c: string;
  cat: ReportCategory;
  title: string;
  desc: string;
  res: ResourceKey | null;
  src: string;
  h: number;
  conf: number;
  pr: Priority;
  st: ReportStatus;
  ev: Array<[Evidence['kind'], string]>;
  note?: string;
  payload?: ReportPayload;
}

const SEEDS: Seed[] = [
  { n: 1041, c: 'c-tingkhong', cat: 'water_shortage', title: 'Community storage tank running low', desc: 'Main storage tank at roughly 20% after the pump line was damaged. Residents are rationing to two collection trips per household per day.', res: 'water', src: 'Field Operator · Dibrugarh', h: 3, conf: 82, pr: 'critical', st: 'pending', ev: [['photo', 'Tank gauge photo'], ['gps', 'Geotag 27.217N 95.175E']] },
  { n: 1042, c: 'c-silapathar', cat: 'medical_emergency', title: 'Paediatric fever cases rising; medicines depleted', desc: 'Community health worker reports 23 children with fever this week. Antipyretic and oral rehydration stock nearly exhausted.', res: 'medicine', src: 'Community Health Worker', h: 6, conf: 76, pr: 'critical', st: 'pending', ev: [['document', 'Clinic tally sheet'], ['photo', 'Medicine shelf photo']] },
  { n: 1043, c: 'c-gogamukh', cat: 'water_shortage', title: 'Tube-well pump failure (recurring)', desc: 'Primary tube-well pump failed again. Water is being collected from a hand pump 2 km away.', res: 'water', src: 'Field Operator · Dhemaji', h: 30, conf: 88, pr: 'critical', st: 'verified', ev: [['photo', 'Pump housing photo'], ['audio', 'Voice note from technician'], ['gps', 'Geotag 27.435N 94.316E']], note: 'Confirmed by depot radio call with the village council.' },
  { n: 1044, c: 'c-naharkatia', cat: 'infrastructure', title: 'Embankment slip partially blocking road', desc: 'Drone imagery shows a slipped embankment section across one lane. Light vehicles can pass with caution.', res: 'fuel', src: 'Drone survey · AEG-D07', h: 9, conf: 91, pr: 'high', st: 'pending', ev: [['photo', 'Aerial image set (4)'], ['gps', 'Flight log coordinates']], payload: { roadId: 'rd-naharkatia-primary', roadStatus: 'restricted' } },
  { n: 1045, c: 'c-sarthebari', cat: 'food_shortage', title: 'Household food stocks below one week', desc: 'Village council survey indicates most households have less than a week of staple food after crop loss.', res: 'food', src: 'Village Council', h: 14, conf: 64, pr: 'high', st: 'pending', ev: [['document', 'Household survey summary']] },
  { n: 1046, c: 'c-chabua', cat: 'accessibility', title: 'Culvert washed out on link road', desc: 'Caller reports a washed-out culvert on the single-lane link road. Location not yet confirmed.', res: null, src: 'SMS Hotline', h: 20, conf: 48, pr: 'medium', st: 'needs_evidence', ev: [], note: 'Requested photo and exact location from caller.', payload: { roadId: 'rd-chabua-primary', roadStatus: 'closed' } },
  { n: 1047, c: 'c-jonai', cat: 'medical_emergency', title: 'Long-term medication running short', desc: 'Residents on insulin and blood-pressure medication report remaining supply of 3–5 days.', res: 'medicine', src: 'Community Health Worker', h: 11, conf: 79, pr: 'high', st: 'pending', ev: [['document', 'Patient count (aggregate)'], ['photo', 'Pharmacy stock photo']] },
  { n: 1048, c: 'c-howly', cat: 'population_change', title: 'Arrival of displaced families from flooded villages', desc: 'Approximately 120 people have arrived and are staying with host families.', res: null, src: 'Partner Relief Organisation', h: 26, conf: 58, pr: 'medium', st: 'pending', ev: [['document', 'Registration list (aggregate)']], payload: { populationDelta: 120 } },
  { n: 1049, c: 'c-sonapur', cat: 'food_shortage', title: 'Claimed food shortage at labour camp', desc: 'Anonymous message claims no food available at a seasonal labour camp.', res: 'food', src: 'SMS Hotline', h: 52, conf: 31, pr: 'low', st: 'rejected', ev: [], note: 'Inventory shows ~14 days of food on hand; site visit found stock adequate.' },
  { n: 1050, c: 'c-chandrapur', cat: 'delivery_failure', title: 'Hygiene kit consignment arrived damaged', desc: 'Roughly a third of the last hygiene kit consignment was water-damaged in transit.', res: 'hygiene', src: 'Field Operator · Kamrup Metropolitan', h: 40, conf: 70, pr: 'medium', st: 'verified', ev: [['photo', 'Damaged cartons photo']], note: 'Receiving note countersigned.' },
  { n: 1051, c: 'c-silapathar', cat: 'food_shortage', title: 'Fortified food packs for infants depleted', desc: 'Stock of fortified infant food and nutrition packs used up; demand driven by high number of young children.', res: 'nutrition', src: 'Partner Relief Organisation', h: 4, conf: 73, pr: 'critical', st: 'pending', ev: [['photo', 'Empty store room'], ['document', 'Distribution register']] },
  { n: 1052, c: 'c-baghbar', cat: 'accessibility', title: 'Boat landing and helipad marking needed', desc: 'Char approach is submerged; a marked boat landing and helipad are requested before the next supply run.', res: null, src: 'Field Operator · Barpeta', h: 18, conf: 85, pr: 'low', st: 'pending', ev: [['photo', 'Landing site photo']] },
  { n: 1053, c: 'c-azara', cat: 'water_shortage', title: 'Turbid water after storm', desc: 'Residents report cloudy tap water following the storm; purification supplies requested.', res: 'water', src: 'SMS Hotline', h: 8, conf: 40, pr: 'medium', st: 'pending', ev: [] },
  { n: 1054, c: 'c-tingkhong', cat: 'delivery_failure', title: 'Previous convoy turned back at waterlogged road', desc: 'Convoy reportedly turned back at a waterlogged section. Driver log not yet received.', res: 'food', src: 'Field Operator · Dibrugarh', h: 36, conf: 80, pr: 'high', st: 'needs_evidence', ev: [['audio', 'Radio call recording']], note: 'Awaiting driver log from depot.' },
  { n: 1055, c: 'c-gogamukh', cat: 'flood', title: 'River overtopping at the Jiadhal bridge approach', desc: 'Water is over the bridge approach and still rising after overnight rain. Gauge board reads about 0.9 m above this morning. Vehicles are turning back.', res: null, src: 'Field Operator · Dhemaji', h: 1.5, conf: 86, pr: 'critical', st: 'pending', ev: [['photo', 'Bridge approach photo'], ['photo', 'Gauge board photo'], ['gps', 'Geotag 27.456N 94.440E']], payload: { roadId: 'rd-gogamukh-primary', roadStatus: 'closed', gaugeId: 'g-jiadhal', waterLevelRiseM: 0.9, bridgeDamaged: false } },
  { n: 1056, c: 'c-jonai', cat: 'inventory_update', title: 'Clinic medicine stock count', desc: 'Physical count at the health post after this week\'s distribution.', res: 'medicine', src: 'Community Health Worker', h: 5, conf: 84, pr: 'medium', st: 'pending', ev: [['document', 'Stock count sheet']], payload: { inventory: { resource: 'medicine', quantity: 520 } } },
  { n: 1057, c: 'c-tingkhong', cat: 'weather_observation', title: 'Strong wind and heavy rain squalls', desc: 'Gusts strong enough to stop outdoor work; visibility poor on the approach road.', res: null, src: 'Field Operator · Dibrugarh', h: 2, conf: 72, pr: 'medium', st: 'pending', ev: [['photo', 'Road visibility photo']], payload: { weather: { rainfallMm: 34, tempC: 19, windKph: 52, visibilityKm: 0.8 } } },
];

export function createReports(): FieldReport[] {
  return SEEDS.map((s) => {
    const submittedAt = hoursAgo(s.h);
    const history: FieldReport['history'] = [{ status: 'pending', at: submittedAt, by: s.src, note: 'Report submitted' }];
    if (s.st !== 'pending') {
      history.push({ status: s.st, at: hoursAgo(Math.max(1, s.h - 4)), by: 'Verification desk', note: s.note ?? '' });
    }
    return {
      id: `FR-${s.n}`,
      communityId: s.c,
      category: s.cat,
      title: s.title,
      description: s.desc,
      resource: s.res,
      source: s.src,
      submittedAt,
      confidence: s.conf,
      priority: s.pr,
      status: s.st,
      evidence: s.ev.map(([kind, label], i) => ({ id: `EV-${s.n}-${i + 1}`, kind, label })),
      history,
      payload: s.payload,
      origin: 'online',
      applied: s.st === 'verified',
    };
  });
}

export const REPORT_CATEGORY_LABELS: Record<ReportCategory, string> = {
  food_shortage: 'Food shortage',
  water_shortage: 'Water shortage',
  medical_emergency: 'Medical emergency',
  infrastructure: 'Damaged infrastructure',
  delivery_failure: 'Delivery failure',
  population_change: 'Population change',
  accessibility: 'Accessibility issue',
  inventory_update: 'Inventory update',
  resource_requirement: 'Resource requirement',
  weather_observation: 'Weather observation',
  flood: 'Flood / emergency',
  stock_damage: 'Stock damaged / expired / lost',
  supply_receipt: 'Supply receipt',
};
