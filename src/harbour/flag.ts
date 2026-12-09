/**
 * Harbour feature flag gate.
 * Enabled by default as of Phase 7; pass `?harbour=0` / `?harbourLab=0` to force off.
 */
export const HARBOUR_DEFAULT_ENABLED = true;

export function isHarbourEnabled(search?: string | null): boolean {
  let query = search;
  if (query === undefined && typeof window !== 'undefined') {
    query = window.location.search;
  }
  if (!query) return HARBOUR_DEFAULT_ENABLED;
  const params = new URLSearchParams(query.startsWith('?') ? query : `?${query}`);
  const flag = params.get('harbour') ?? params.get('harbourLab');
  if (flag === '1' || flag === 'true') return true;
  if (flag === '0' || flag === 'false') return false;
  return HARBOUR_DEFAULT_ENABLED;
}
