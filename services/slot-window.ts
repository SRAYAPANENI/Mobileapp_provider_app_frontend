/**
 * A booked visit's trip opens shortly before it (server: app/domain/slot_window.py,
 * which sends `trip_opens_at` with the job). The room is open from the hire,
 * but Navigate, "I'm here" and the code wait until then — unless the customer
 * agreed to earlier, which the provider confirms ("Start early").
 */

// Jobs the provider said the customer agreed to start early. Kept while the
// app runs: once they set off, the server knows (navigation_started_at).
const early = new Set<string>();

export function startEarly(jobId: string): void {
  early.add(jobId);
}

export function isEarly(jobId: string): boolean {
  return early.has(jobId);
}

/** When the trip opens, if it's still held back now; else null (go ahead). */
export function tripHeldUntil(jobId: string, detail: any, status: string, now = Date.now()): number | null {
  if (status !== 'ACCEPTED' || !detail?.trip_opens_at) return null;
  if (detail.navigation_started_at || detail.arrived_at || early.has(jobId)) return null;
  const opens = new Date(detail.trip_opens_at).getTime();
  return Number.isFinite(opens) && now < opens ? opens : null;
}

/** "in 2 days" / "in 3 h 20 min" / "in 45 min". */
export function startsIn(ms: number, now = Date.now()): string {
  const min = Math.max(1, Math.round((ms - now) / 60000));
  if (min < 60) return `in ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return min % 60 ? `in ${hours} h ${min % 60} min` : `in ${hours} h`;
  const days = Math.round(hours / 24);
  return days === 1 ? 'tomorrow' : `in ${days} days`;
}
