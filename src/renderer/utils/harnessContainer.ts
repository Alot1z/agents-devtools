/**
 * Summary line for the JSONL container row in Settings -> Harnesses.
 *
 * Kept out of the component file so the section module exports components only
 * (fast refresh) and the copy can be unit-tested directly.
 *
 * The container owns no root, so a project count would be meaningless there; a
 * profile count is honest and says whether the container is doing anything
 * before the reader scans the per-profile rows.
 */
export function containerSummary(profileCount: number, availableCount: number): string {
  if (profileCount === 0) {
    return 'Container — no profiles yet; add one below';
  }
  const profiles = `${profileCount} profile${profileCount === 1 ? '' : 's'}`;
  const available = availableCount < profileCount ? ` (${availableCount} available)` : '';
  return `Container — each profile/root row below carries its own project count; ${profiles}${available}`;
}
