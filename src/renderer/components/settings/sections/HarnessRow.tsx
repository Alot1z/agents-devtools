/**
 * HarnessRow - one session-source row in Settings -> Harnesses.
 *
 * Extracted from the section so a row's controls are not nested inside the
 * section's per-group mapping, and so the section module exports components
 * only. The row owns no state: the section passes the descriptor plus the
 * callbacks for the actions the row offers.
 */

import { CheckCircle2, FolderPlus, Pencil, RotateCcw, Trash2, XCircle } from 'lucide-react';

import type { HarnessDescriptor } from '@shared/types';

/**
 * Badge text per descriptor kind.
 *
 * A total Record rather than a fallback chain: TypeScript requires a label for
 * every kind, and a kind with no label renders nothing instead of silently
 * reusing "store" for something that is not a store (the container row for
 * JSONL profiles was mislabelled that way).
 */
const ROW_KIND_LABEL: Record<HarnessDescriptor['kind'], string> = {
  files: 'JSONL tree',
  store: 'store',
  container: 'container',
  detected: 'detection only',
};

interface HarnessRowProps {
  descriptor: HarnessDescriptor;
  drafts: Record<string, string>;
  saving: boolean;
  containerText: string;
  onToggle: (id: string, enabled: boolean) => void;
  onDraftChange: (id: string, value: string) => void;
  onCommitRoot: (id: string) => void;
  onResetRoot: (id: string) => void;
  onEditProfile: (profileId: string) => void;
  onRemoveProfile: (profileId: string) => void;
  onUseAsProfile: (descriptor: HarnessDescriptor) => void;
}

export const HarnessRow = ({
  descriptor,
  drafts,
  saving,
  containerText,
  onToggle,
  onDraftChange,
  onCommitRoot,
  onResetRoot,
  onEditProfile,
  onRemoveProfile,
  onUseAsProfile,
}: Readonly<HarnessRowProps>): React.JSX.Element => {
  const isProfile = descriptor.id.startsWith('jsonl:');
  const isSyntheticRoot = descriptor.id === 'jsonl:__root';
  const isJsonlContainer = descriptor.id === 'jsonl';
  const isDetectionOnly = descriptor.kind === 'detected';
  // Claude always runs and its root is configured in General; showing
  // harness-level controls here would be a dead control.
  const isBuiltinClaude = descriptor.id === 'claude';
  const enabled = descriptor.enabled;
  const projectCount = `${descriptor.projectCount} project${descriptor.projectCount === 1 ? '' : 's'}`;

  const statusText = isBuiltinClaude
    ? 'Always on — root configured in General settings'
    : isDetectionOnly
      ? 'Not implemented — root presence only'
      : isJsonlContainer
        ? containerText
        : isSyntheticRoot
          ? `Always active while a JSONL root override is set — ${projectCount}`
          : projectCount;

  return (
    <div className="rounded-md border p-3" style={{ borderColor: 'var(--color-border)' }}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
              {descriptor.name}
            </span>
            <span
              className="rounded px-1.5 py-0.5 text-[10px]"
              data-kind={descriptor.kind}
              style={{
                backgroundColor: 'var(--color-surface-raised)',
                color: 'var(--color-text-muted)',
              }}
            >
              {ROW_KIND_LABEL[descriptor.kind]}
            </span>
            {descriptor.available ? (
              <span className="flex items-center gap-1 text-[10px] text-emerald-400">
                <CheckCircle2 className="size-3" />
                detected
              </span>
            ) : (
              <span
                className="flex items-center gap-1 text-[10px]"
                style={{ color: 'var(--color-text-muted)' }}
              >
                <XCircle className="size-3" />
                {isDetectionOnly ? 'not detected' : !enabled ? 'disabled' : 'not found'}
              </span>
            )}
          </div>
          {descriptor.detail && (
            <p className="mt-0.5 text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
              {descriptor.detail}
            </p>
          )}
          {isDetectionOnly && (
            <>
              <p
                className="mt-0.5 truncate text-[11px]"
                style={{ color: 'var(--color-text-muted)' }}
              >
                {descriptor.root}
              </p>
              <button
                onClick={() => onUseAsProfile(descriptor)}
                disabled={saving}
                title="Prefill a JSON/JSONL profile from this root"
                className="mt-1 flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] disabled:opacity-50"
                style={{
                  backgroundColor: 'var(--color-surface-raised)',
                  color: 'var(--color-text-secondary)',
                }}
              >
                <FolderPlus className="size-3" />
                Use as JSONL folder
              </button>
            </>
          )}
          <p className="mt-0.5 text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
            {statusText}
          </p>
        </div>
        {!isBuiltinClaude && !isDetectionOnly && !isSyntheticRoot && !isJsonlContainer && (
          <label
            className="flex shrink-0 items-center gap-2 text-xs"
            style={{ color: 'var(--color-text-muted)' }}
          >
            <input
              type="checkbox"
              checked={enabled}
              disabled={saving}
              onChange={(event) => onToggle(descriptor.id, event.target.checked)}
            />
            Enabled
          </label>
        )}
      </div>

      {!isProfile && !isBuiltinClaude && !isDetectionOnly && (
        <div className="mt-2 flex items-center gap-2">
          <input
            type="text"
            value={drafts[descriptor.id] ?? descriptor.root}
            disabled={saving}
            onChange={(event) => onDraftChange(descriptor.id, event.target.value)}
            onBlur={() => onCommitRoot(descriptor.id)}
            spellCheck={false}
            className="min-w-0 flex-1 rounded border px-2 py-1 text-[11px] outline-none"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          />
          <button
            onClick={() => onResetRoot(descriptor.id)}
            disabled={saving}
            title="Use the default root"
            className="rounded p-1 disabled:opacity-50"
            style={{ color: 'var(--color-text-muted)' }}
          >
            <RotateCcw className="size-3.5" />
          </button>
        </div>
      )}

      {isProfile && (
        <div className="mt-2 flex items-center gap-2">
          <span
            className="min-w-0 flex-1 truncate text-[11px]"
            style={{ color: 'var(--color-text-muted)' }}
          >
            {descriptor.root}
          </span>
          {descriptor.id !== 'jsonl:__root' && (
            <button
              onClick={() => onEditProfile(descriptor.id.slice('jsonl:'.length))}
              disabled={saving}
              title="Edit profile"
              className="rounded p-1 disabled:opacity-50"
              style={{ color: 'var(--color-text-muted)' }}
            >
              <Pencil className="size-3.5" />
            </button>
          )}
          <button
            onClick={() => onRemoveProfile(descriptor.id.slice('jsonl:'.length))}
            disabled={saving}
            title="Remove profile"
            className="rounded p-1 text-red-400 disabled:opacity-50"
          >
            <Trash2 className="size-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
