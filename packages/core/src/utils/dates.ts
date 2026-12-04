export const DAY_MS = 86_400_000;
export const daysFromNow = (d: number) => new Date(Date.now() + d * DAY_MS).toISOString();
export const daysAgo = (d: number) => daysFromNow(-d);
export const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString();
export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const isoDate = (d: Date) => d.toISOString().slice(0, 10);
export function inRange(iso: string, from: string | null, to: string | null) {
  const t = new Date(iso).getTime();
  if (from && t < new Date(from).getTime()) return false;
  if (to && t > new Date(to).getTime() + DAY_MS - 1) return false;
  return true;
}
