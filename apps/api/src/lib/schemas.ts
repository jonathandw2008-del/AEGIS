/**
 * Server-side input validation for every engine command. The engine enforces business rules and permissions;
 * these schemas guarantee the shapes and bounds it relies on, so malformed or hostile input is rejected (400)
 * before any rule runs.
 */
import { z } from 'zod';
import type { CommandName } from '@aegis/core/engine/engine';
import { REGION_NAMES } from '@aegis/core/data/regions';

const id = z.string().min(1).max(80);
const text = (max: number) => z.string().max(max);
const resource = z.enum(['food', 'water', 'medicine', 'medical', 'hygiene', 'fuel', 'emergency', 'nutrition']);
const priority = z.enum(['critical', 'high', 'medium', 'low']);
const risk = z.enum(['critical', 'warning', 'stable']);
/** Configured operational regions (Assam districts, packages/core data/regions.ts). */
const region = z.enum(REGION_NAMES);
const availability = z.enum(['available', 'on_task', 'off_duty']);
const roleId = z.enum(['admin', 'coordinator', 'analyst']);
const qty = z.number().finite().min(0).max(10_000_000);
const count = z.number().int().min(0).max(10_000_000);
const reviewOpts = z.object({
  quantity: qty.optional(), vehicleId: id.nullable().optional(), routeId: id.optional(), etaHours: z.number().finite().min(0).max(1000).optional(),
  score: z.number().finite().optional(), risk: risk.optional(),
}).strict();

const ageGroups = z.object({ children: count, adults: count, elderly: count }).strict();
const needGroups = z.object({ pregnant: count, chronic: count, medication: count, disability: count, specialDiet: count }).strict();

const evidence = z.object({
  id: id, kind: z.enum(['photo', 'document', 'gps', 'audio']), label: text(200),
  thumbnail: z.string().max(200_000).optional(), sizeKb: z.number().min(0).max(1_000_000).optional(),
  /** Server-mode upload reference (evidence row id). */
  storageId: z.string().uuid().optional(),
}).strict();

const payload = z.object({
  inventory: z.object({ resource, quantity: qty }).strict().optional(),
  populationDelta: z.number().int().min(-1_000_000).max(1_000_000).optional(),
  requirement: z.object({ resource, quantity: qty }).strict().optional(),
  stockAdjustment: z.object({ resource, delta: z.number().int().min(-10_000_000).max(10_000_000), cause: z.enum(['damaged', 'expired', 'lost', 'received']) }).strict().optional(),
  roadId: id.optional(),
  roadStatus: z.enum(['open', 'restricted', 'closed']).optional(),
  bridgeDamaged: z.boolean().optional(),
  gaugeId: id.optional(),
  waterLevelRiseM: z.number().finite().min(-50).max(50).optional(),
  weather: z.object({ rainfallMm: z.number().min(0).max(2000), tempC: z.number().min(-80).max(70), windKph: z.number().min(0).max(500), visibilityKm: z.number().min(0).max(100) }).strict().optional(),
}).strict();

const recommendation = z.object({
  id, communityId: id, resource, required: qty, available: qty, recommended: qty, score: z.number().finite(), priority,
  factors: z.array(z.any()).max(50), reason: text(2000), risk,
}).passthrough();

export const COMMAND_SCHEMAS: Record<CommandName, z.ZodType> = {
  'operator.update': z.object({ id, patch: z.object({ roleId: roleId.optional(), zones: z.array(region).max(REGION_NAMES.length).optional(), status: z.enum(['active', 'suspended']).optional(), availability: availability.optional() }).strict() }).strict(),
  'operator.create': z.object({ name: text(120).min(1), email: z.string().email().max(200), roleId, zones: z.array(region).max(REGION_NAMES.length) }).strict(),
  'profile.update': z.object({ name: text(120).min(1).optional(), availability: availability.optional() }).strict(),
  'allocation.request': z.object({ communityId: id, resource, quantity: qty, priority, reason: text(1000) }).strict(),
  'allocation.review': z.object({ id, decision: z.enum(['approved', 'declined']), note: text(1000), opts: reviewOpts.optional() }).strict(),
  'allocation.withdraw': z.object({ id }).strict(),
  'allocation.confirm': z.object({
    communityId: id, resource, quantity: qty, priority, score: z.number().finite(), risk, rationale: text(2000),
    vehicleId: id.nullable().optional(), routeId: id.optional(), etaHours: z.number().finite().min(0).max(1000).optional(),
  }).strict(),
  'allocation.cancel': z.object({ id }).strict(),
  'recommendation.decide': z.object({ rec: recommendation, decision: z.enum(['approved', 'rejected']), reason: text(1000), opts: reviewOpts.omit({ score: true, risk: true }).optional() }).strict(),
  'delivery.updateStatus': z.object({ id, status: z.enum(['pending', 'assigned', 'in_transit', 'delayed', 'completed']), note: text(500).optional(), receivedQuantity: qty.optional() }).strict(),
  'delivery.verify': z.object({ id, note: text(500).optional() }).strict(),
  'delivery.assignVehicle': z.object({ deliveryId: id, vehicleId: id }).strict(),
  'delivery.setRoute': z.object({ deliveryId: id, routeId: id, routeName: text(200), etaHours: z.number().finite().min(0).max(1000) }).strict(),
  'vehicle.refuel': z.object({ vehicleId: id }).strict(),
  'vehicle.setMaintenance': z.object({ vehicleId: id, on: z.boolean() }).strict(),
  'road.override': z.object({ roadId: id, roadName: text(200), status: z.enum(['open', 'restricted', 'closed']).nullable(), note: text(500) }).strict(),
  'alert.acknowledge': z.object({ id: text(200).min(1), title: text(300) }).strict(),
  'alert.resolve': z.object({ id: text(200).min(1), title: text(300) }).strict(),
  'report.verify': z.object({ id, status: z.enum(['pending', 'verified', 'rejected', 'needs_evidence']), note: text(1000) }).strict(),
  'report.submit': z.object({
    communityId: id,
    category: z.enum(['food_shortage', 'water_shortage', 'medical_emergency', 'infrastructure', 'delivery_failure', 'population_change', 'accessibility', 'inventory_update', 'resource_requirement', 'weather_observation', 'flood', 'stock_damage', 'supply_receipt']),
    title: text(200).min(1), description: text(4000), resource: resource.nullable(), source: text(200), confidence: z.number().min(0).max(100),
    priority, evidence: z.array(evidence).max(10), payload: payload.optional(), origin: z.enum(['online', 'offline']).optional(), applied: z.boolean().optional(),
    location: z.object({
      lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180), accuracyM: z.number().min(0).max(100_000).optional(),
      capturedAt: z.string().datetime({ offset: true }), source: z.literal('device_gps'),
    }).strict().optional(),
  }).strict(),
  'community.update': z.object({ id, patch: z.object({ ageGroups: ageGroups.optional(), needGroups: needGroups.optional(), population: count.min(1).optional(), households: count.min(1).optional() }).strict() }).strict(),
  'inventory.set': z.object({ communityId: id, resource, qty }).strict(),
  'sim.advanceDays': z.object({ days: z.number().int().min(1).max(30) }).strict(),
  'central.receiveIncoming': z.object({ key: resource }).strict(),
  'inventory.adjust': z.object({
    location: z.enum(['depot', 'community']), depotId: id.nullable().optional(), communityId: id.nullable().optional(), resource,
    kind: z.enum(['increase', 'decrease', 'count', 'incoming', 'receive_incoming', 'damaged', 'expired', 'lost']),
    quantity: z.number().int().min(0).max(10_000_000), reason: text(500).trim().min(3),
  }).strict(),
  'inventory.threshold': z.object({ depotId: id, resource, minThreshold: z.number().int().min(0).max(10_000_000), reason: text(500).trim().min(3) }).strict(),
  'settings.coefficient': z.object({ group: z.enum(['children', 'adults', 'elderly', 'pregnant', 'chronic', 'medication', 'disability', 'specialDiet']), resource, value: z.number().finite().min(0).max(1000) }).strict(),
  'settings.resetCoefficients': z.object({}).strict(),
  'settings.thresholds': z.object({ criticalDays: z.number().min(0).max(365).optional(), warningDays: z.number().min(0).max(365).optional(), targetCoverageDays: z.number().min(0).max(365).optional(), forecastHorizon: z.number().int().min(1).max(365).optional() }).strict(),
  'category.update': z.object({ key: resource, patch: z.object({ criticality: z.number().min(0).max(10).optional(), enabled: z.boolean().optional() }).strict() }).strict(),
};

export const pushEventSchema = z.object({
  id: z.string().uuid(),
  command: z.object({ name: z.string().max(60), input: z.unknown() }),
  ids: z.array(id).max(10).optional(),
  keys: z.array(z.object({ key: text(200), baseVersion: z.number().int().min(0) })).max(20),
  createdAt: z.string().datetime({ offset: true }),
  offline: z.boolean(),
  force: z.boolean().optional(),
});

export const pushRequestSchema = z.object({
  deviceId: z.string().min(4).max(60),
  events: z.array(pushEventSchema).min(1).max(100),
});
