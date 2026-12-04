import type { Coefficients, DemographicGroup, ResourceCategory, ResourceKey } from '../types/index';

export const RESOURCE_KEYS: ResourceKey[] = ['food', 'water', 'medicine', 'medical', 'hygiene', 'fuel', 'emergency', 'nutrition'];

export const RESOURCE_CATEGORIES: ResourceCategory[] = [
  { key: 'food', name: 'Food rations', shortName: 'Food', unit: 'kg', criticality: 5, enabled: true },
  { key: 'water', name: 'Drinking water', shortName: 'Water', unit: 'L', criticality: 5, enabled: true },
  { key: 'medicine', name: 'Medicines', shortName: 'Medicine', unit: 'doses', criticality: 5, enabled: true },
  { key: 'medical', name: 'Medical supplies', shortName: 'Medical', unit: 'units', criticality: 4, enabled: true },
  { key: 'hygiene', name: 'Hygiene kits', shortName: 'Hygiene', unit: 'kits', criticality: 3, enabled: true },
  { key: 'fuel', name: 'Fuel', shortName: 'Fuel', unit: 'L', criticality: 3, enabled: true },
  { key: 'emergency', name: 'Emergency supplies', shortName: 'Emergency', unit: 'kits', criticality: 4, enabled: true },
  { key: 'nutrition', name: 'Special nutritional supplies', shortName: 'Nutrition', unit: 'packs', criticality: 4, enabled: true },
];

export const DEMOGRAPHIC_LABELS: Record<DemographicGroup, string> = {
  children: 'Children',
  adults: 'Adults',
  elderly: 'Elderly residents',
  pregnant: 'Pregnant individuals',
  chronic: 'Chronic medical needs',
  medication: 'Regular medication',
  disability: 'People with disabilities',
  specialDiet: 'Special dietary needs',
};

export const AGE_GROUP_KEYS = ['children', 'adults', 'elderly'] as const;
export const NEED_GROUP_KEYS = ['pregnant', 'chronic', 'medication', 'disability', 'specialDiet'] as const;

const z = (o: Partial<Record<ResourceKey, number>>): Record<ResourceKey, number> => ({
  food: 0, water: 0, medicine: 0, medical: 0, hygiene: 0, fuel: 0, emergency: 0, nutrition: 0, ...o,
});

/**
 * DEMO requirement coefficients — per person, per day, in each category's unit.
 * Age-group rows are a base requirement; need-group rows are ADDITIONAL requirements
 * layered on top. These are illustrative assumptions for the prototype, NOT medical
 * or humanitarian standards, and are editable in Settings → Requirement model.
 */
export const DEFAULT_COEFFICIENTS: Coefficients = {
  children: z({ food: 0.4, water: 2.5, medicine: 0.03, medical: 0.01, hygiene: 0.04, fuel: 0.1, emergency: 0.004, nutrition: 0.2 }),
  adults: z({ food: 0.6, water: 3.5, medicine: 0.01, medical: 0.005, hygiene: 0.025, fuel: 0.15, emergency: 0.003 }),
  elderly: z({ food: 0.5, water: 3.0, medicine: 0.06, medical: 0.02, hygiene: 0.03, fuel: 0.2, emergency: 0.006, nutrition: 0.1 }),
  pregnant: z({ food: 0.15, water: 1.0, medicine: 0.05, medical: 0.03, hygiene: 0.02, emergency: 0.005, nutrition: 0.6 }),
  chronic: z({ water: 0.5, medicine: 0.3, medical: 0.05, hygiene: 0.01, emergency: 0.005, nutrition: 0.1 }),
  medication: z({ medicine: 1.0, medical: 0.02 }),
  disability: z({ medical: 0.08, hygiene: 0.02, fuel: 0.05, emergency: 0.02 }),
  specialDiet: z({ nutrition: 0.8 }),
};

/** Demo mapping shown on Population Intelligence (configurable assumption, not prescription). */
export const REQUIREMENT_MAP: { group: DemographicGroup | 'general' | 'emergency'; label: string; resources: ResourceKey[] }[] = [
  { group: 'children', label: 'Children', resources: ['nutrition', 'medicine', 'hygiene'] },
  { group: 'elderly', label: 'Elderly residents', resources: ['medicine', 'medical', 'fuel'] },
  { group: 'chronic', label: 'Chronic medical needs', resources: ['medicine', 'medical'] },
  { group: 'medication', label: 'Regular medication', resources: ['medicine'] },
  { group: 'pregnant', label: 'Pregnant individuals', resources: ['nutrition', 'medical', 'water'] },
  { group: 'disability', label: 'People with disabilities', resources: ['medical', 'emergency'] },
  { group: 'specialDiet', label: 'Special dietary needs', resources: ['nutrition'] },
  { group: 'general', label: 'General population', resources: ['food', 'water', 'hygiene'] },
  { group: 'emergency', label: 'Emergency vulnerability', resources: ['emergency', 'water', 'food'] },
];

/** Central depot stock as "days of total network demand" — resolved to units in seed.ts. */
export const CENTRAL_STOCK_DAYS: Record<ResourceKey, { available: number; incoming: number; min: number }> = {
  food: { available: 4.5, incoming: 2, min: 2 },
  water: { available: 3, incoming: 1.5, min: 1.5 },
  medicine: { available: 5, incoming: 1, min: 2 },
  medical: { available: 6, incoming: 2, min: 2 },
  hygiene: { available: 5, incoming: 1, min: 2 },
  fuel: { available: 3.5, incoming: 2, min: 1.5 },
  emergency: { available: 10, incoming: 0, min: 3 },
  nutrition: { available: 3.5, incoming: 1, min: 1.5 },
};
