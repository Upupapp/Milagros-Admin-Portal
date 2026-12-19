/** A cleared/partial wall-time is an empty draft, never the previous timestamp. */
export function reliefLocalTime(iso: string): string {
  const value = Date.parse(iso);
  return Number.isFinite(value) ? new Date(value + 8 * 3600000).toISOString().slice(0, 19) : '';
}
export function reliefTimeFromPHT(value: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(value)) return '';
  const normalized = value.length === 16 ? value + ':00' : value,
    parsed = Date.parse(normalized + '+08:00');
  if (!Number.isFinite(parsed)) return '';
  const iso = new Date(parsed).toISOString();
  return reliefLocalTime(iso) === normalized ? iso : '';
}
/**
 * Review run 3 (19 Dec 2026): a form's default time is now, to the minute (never later than now, so it is never "in
 * the future"); `days` moves it forward, for a "check again by" default.
 */
export function reliefNowToMinute(days = 0, now = Date.now()): string {
  return new Date(Math.floor(now / 60_000) * 60_000 + days * 86_400_000).toISOString();
}
