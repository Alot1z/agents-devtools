/**
 * Short badge label for a harness id.
 *
 * Returns null for Claude (the default, so existing projects stay unlabelled)
 * and for unknown/empty ids.
 */

const NAMES: Record<string, string> = {
  'chat-on-steroids': 'Chat On Steroids',
  codex: 'Codex',
};

export function harnessLabel(id: string | null | undefined): string | null {
  if (!id || id === 'claude') {
    return null;
  }
  if (id.startsWith('jsonl:')) {
    return 'JSONL';
  }
  return NAMES[id] ?? id;
}
