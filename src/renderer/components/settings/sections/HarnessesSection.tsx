/**
 * HarnessesSection - session sources the app reads.
 *
 * Shows every registered harness (Claude, Codex, JSONL export profiles,
 * Chat On Steroids), detection-only roots for harnesses without a reader yet, whether
 * each root is currently readable, an enable toggle and a root override. JSONL
 * export profiles can be added here without code changes.
 */

import { useCallback, useEffect, useState } from 'react';

import { api } from '@renderer/api';
import { useStore } from '@renderer/store';
import {
  CheckCircle2,
  FolderPlus,
  Loader2,
  Pencil,
  RotateCcw,
  Trash2,
  XCircle,
} from 'lucide-react';

import type { AppConfig } from '@renderer/types/data';
import type { HarnessDescriptor } from '@shared/types';

interface HarnessesSectionProps {
  config: AppConfig;
  saving: boolean;
  updateConfig: (
    section: keyof AppConfig,
    data: Partial<AppConfig[keyof AppConfig]>
  ) => Promise<boolean>;
}

type HarnessConfig = NonNullable<AppConfig['harnesses']>;

const EMPTY: HarnessConfig = { enabled: {}, roots: {}, profiles: [] };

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

/**
 * Summary line for the JSONL container row.
 *
 * It owns no root, so a project count would be meaningless there; a profile
 * count is honest and tells the reader whether the container is doing anything
 * before they scan the per-profile rows.
 */
export function containerSummary(profileCount: number, availableCount: number): string {
  if (profileCount === 0) {
    return 'Container — no profiles yet; add one below';
  }
  const profiles = `${profileCount} profile${profileCount === 1 ? '' : 's'}`;
  const available = availableCount < profileCount ? ` (${availableCount} available)` : '';
  return `Container — each profile/root row below carries its own project count; ${profiles}${available}`;
}

function harnessConfigOf(config: AppConfig): HarnessConfig {
  const raw = config.harnesses;
  if (!raw) {
    return EMPTY;
  }
  return {
    enabled: raw.enabled ?? {},
    roots: raw.roots ?? {},
    profiles: raw.profiles ?? [],
  };
}

export const HarnessesSection = ({
  config,
  saving,
  updateConfig,
}: Readonly<HarnessesSectionProps>): React.JSX.Element => {
  const [descriptors, setDescriptors] = useState<HarnessDescriptor[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [profileId, setProfileId] = useState('');
  const [profileName, setProfileName] = useState('');
  const [profileRoot, setProfileRoot] = useState('');
  const [profileFormat, setProfileFormat] = useState<'claude' | 'jsonl' | 'json'>('claude');
  const [profileRecordsPath, setProfileRecordsPath] = useState('');
  const [profileGrouping, setProfileGrouping] = useState<'file' | 'field'>('file');
  const [profileFieldMap, setProfileFieldMap] = useState('');
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [prefillFrom, setPrefillFrom] = useState<string | null>(null);

  const harnessConfig = harnessConfigOf(config);

  // Detection-only rows are otherwise dead ends: they prove a root exists but
  // there is no reader for its format. Prefilling a JSON/JSONL profile from the
  // detected root turns that probe into a usable source without a new parser.
  const prefillProfileFromDetected = (descriptor: HarnessDescriptor): void => {
    setError(null);
    setEditingProfileId(null);
    setProfileId(descriptor.id);
    setProfileName(`${descriptor.name} exports`);
    setProfileRoot(descriptor.root);
    setProfileFormat('claude');
    setProfileRecordsPath('');
    setProfileGrouping('file');
    setProfileFieldMap('');
    setPrefillFrom(descriptor.name);
    document
      .getElementById('profile-form')
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  };

  const profileRows = descriptors.filter(
    (descriptor) => descriptor.id.startsWith('jsonl:') && descriptor.id !== 'jsonl:__root'
  );
  const containerText = containerSummary(
    profileRows.length,
    profileRows.filter((descriptor) => descriptor.available).length
  );
  const detectionRows = descriptors.filter((descriptor) => descriptor.kind === 'detected');
  const readableRows = descriptors.filter((descriptor) => descriptor.kind !== 'detected');
  const groups = [
    { key: 'readable', title: 'Readable sources', items: readableRows },
    { key: 'detected', title: 'Detection only', items: detectionRows },
  ].filter((group) => group.items.length > 0);

  const load = useCallback(async (): Promise<void> => {
    setLoading(true);
    setError(null);
    try {
      const list = (await api.harnesses?.list()) ?? [];
      setDescriptors(list);
      setDrafts(Object.fromEntries(list.map((entry) => [entry.id, entry.root])));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : String(loadError));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async (next: HarnessConfig): Promise<boolean> => {
    setError(null);
    const saved = await updateConfig('harnesses', next);
    if (!saved) {
      return false;
    }

    // The main process invalidated harness stores. Refresh the project lists
    // first so the aggregator's bindings (and therefore descriptor project
    // counts) are rebuilt before the Settings rows are reloaded.
    try {
      await Promise.all([
        useStore.getState().fetchProjects(),
        useStore.getState().fetchRepositoryGroups(),
      ]);
    } catch (refreshError) {
      setError(refreshError instanceof Error ? refreshError.message : String(refreshError));
    }
    await load();
    return true;
  };

  const toggle = (id: string, enabled: boolean): void => {
    void save({ ...harnessConfig, enabled: { ...harnessConfig.enabled, [id]: enabled } });
  };

  const commitRoot = (id: string): void => {
    const draft = drafts[id]?.trim() ?? '';
    const current = harnessConfig.roots[id] ?? null;
    if ((draft || null) === current) {
      return;
    }
    const roots = { ...harnessConfig.roots };
    if (draft) {
      roots[id] = draft;
    } else {
      delete roots[id];
    }
    void save({ ...harnessConfig, roots });
  };

  const resetRoot = (id: string): void => {
    const roots = { ...harnessConfig.roots };
    delete roots[id];
    void save({ ...harnessConfig, roots });
  };

  const resetProfileForm = (): void => {
    setPrefillFrom(null);
    setProfileId('');
    setProfileName('');
    setProfileRoot('');
    setProfileFormat('claude');
    setProfileRecordsPath('');
    setProfileGrouping('file');
    setProfileFieldMap('');
    setEditingProfileId(null);
  };

  const startEditProfile = (id: string): void => {
    const profile = harnessConfig.profiles.find((entry) => entry.id === id);
    if (!profile) {
      return;
    }
    setError(null);
    setEditingProfileId(profile.id);
    setProfileId(profile.id);
    setProfileName(profile.name);
    setProfileRoot(profile.rootPath);
    setProfileFormat(profile.format ?? 'claude');
    setProfileRecordsPath(profile.recordsPath ?? '');
    setProfileGrouping(profile.sessionGrouping ?? 'file');
    setProfileFieldMap(profile.fieldMap ? JSON.stringify(profile.fieldMap, null, 2) : '');
  };

  const addProfile = (): void => {
    const id = profileId.trim().toLowerCase();
    const name = profileName.trim();
    const rootPath = profileRoot.trim();
    if (!id || !name || !rootPath) {
      setError('Profile id, name and an absolute folder are required.');
      return;
    }
    if (
      harnessConfig.profiles.some((profile) => profile.id === id && profile.id !== editingProfileId)
    ) {
      setError(`A profile with id "${id}" already exists.`);
      return;
    }

    let fieldMap: NonNullable<AppConfig['harnesses']>['profiles'][number]['fieldMap'];
    if (profileFormat !== 'claude') {
      if (!profileFieldMap.trim()) {
        setError('A custom JSON/JSONL format needs a field map.');
        return;
      }
      try {
        const parsed: unknown = JSON.parse(profileFieldMap);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
          setError('The field map must be a JSON object.');
          return;
        }
        fieldMap = parsed as typeof fieldMap;
      } catch {
        setError('The field map is not valid JSON.');
        return;
      }
      if (profileFormat === 'json' && !profileRecordsPath.trim()) {
        setError('A JSON-file profile needs the path to its records array (e.g. turns).');
        return;
      }
    }

    const nextProfile = {
      id,
      name,
      rootPath,
      ...(profileFormat !== 'claude' ? { format: profileFormat } : {}),
      ...(profileFormat === 'json' ? { recordsPath: profileRecordsPath.trim() } : {}),
      ...(profileFormat !== 'claude' && profileGrouping === 'field'
        ? { sessionGrouping: 'field' as const }
        : {}),
      ...(fieldMap && profileFormat !== 'claude' ? { fieldMap } : {}),
    };
    const profiles = editingProfileId
      ? harnessConfig.profiles.map((profile) =>
          profile.id === editingProfileId ? nextProfile : profile
        )
      : [...harnessConfig.profiles, nextProfile];
    // A renamed profile is a new source id; its old enable flag must not linger
    // and silently disable a future profile that reuses the old id.
    const enabled = { ...harnessConfig.enabled };
    if (editingProfileId && editingProfileId !== id) {
      delete enabled[`jsonl:${editingProfileId}`];
    }
    void save({ ...harnessConfig, enabled, profiles }).then((saved) => {
      if (saved) {
        resetProfileForm();
      }
    });
  };

  const removeProfile = (id: string): void => {
    if (editingProfileId === id) {
      resetProfileForm();
    }
    const roots = { ...harnessConfig.roots };
    const enabled = { ...harnessConfig.enabled };
    // Drop the profile's own enable flag too: re-adding the same id must start
    // from the default (enabled), not silently inherit the removed state.
    delete enabled[`jsonl:${id}`];
    // The adapter's own root field creates a reserved `__root` profile; remove
    // it together with the profile so the row cannot reappear.
    if (id === '__root') {
      delete roots.jsonl;
    }
    void save({
      ...harnessConfig,
      enabled,
      roots,
      profiles: harnessConfig.profiles.filter((profile) => profile.id !== id),
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-medium" style={{ color: 'var(--color-text)' }}>
            Session sources
          </h2>
          <p className="mt-1 text-xs" style={{ color: 'var(--color-text-muted)' }}>
            The app reads Claude Code by default. Other agent harnesses are read from their own
            local stores, read-only. Detection-only entries are roots we can see but do not read
            yet; any of them can be pointed at as a JSON/JSONL export folder.
          </p>
        </div>
        <button
          onClick={() => void load()}
          disabled={loading || saving}
          title="Re-run detection"
          className="flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] disabled:opacity-50"
          style={{
            backgroundColor: 'var(--color-surface-raised)',
            color: 'var(--color-text-secondary)',
          }}
        >
          <RotateCcw className="size-3.5" />
          Re-detect
        </button>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/20 bg-red-500/10 px-3 py-2">
          <p className="text-xs text-red-400">{error}</p>
        </div>
      )}

      <div className="space-y-6">
        {loading && (
          <div
            className="flex items-center gap-2 text-xs"
            style={{ color: 'var(--color-text-muted)' }}
          >
            <Loader2 className="size-3.5 animate-spin" />
            Detecting harnesses...
          </div>
        )}

        {!loading &&
          groups.map((group) => (
            <section key={group.key} data-group={group.key}>
              <h3
                className="text-[11px] font-medium uppercase tracking-wide"
                style={{ color: 'var(--color-text-muted)' }}
              >
                {group.title} · {group.items.length}
              </h3>
              <div className="mt-2 space-y-3">
                {group.items.map((descriptor) => {
                  const isProfile = descriptor.id.startsWith('jsonl:');
                  const isSyntheticRoot = descriptor.id === 'jsonl:__root';
                  const isJsonlContainer = descriptor.id === 'jsonl';
                  const isDetectionOnly = descriptor.kind === 'detected';
                  // Claude always runs and its root is configured in General; showing
                  // harness-level controls here would be a dead control.
                  const isBuiltinClaude = descriptor.id === 'claude';
                  const enabled = descriptor.enabled;
                  return (
                    <div
                      key={descriptor.id}
                      className="rounded-md border p-3"
                      style={{ borderColor: 'var(--color-border)' }}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span
                              className="text-sm font-medium"
                              style={{ color: 'var(--color-text)' }}
                            >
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
                                {isDetectionOnly
                                  ? 'not detected'
                                  : !enabled
                                    ? 'disabled'
                                    : 'not found'}
                              </span>
                            )}
                          </div>
                          {descriptor.detail && (
                            <p
                              className="mt-0.5 text-[11px]"
                              style={{ color: 'var(--color-text-muted)' }}
                            >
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
                                onClick={() => prefillProfileFromDetected(descriptor)}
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
                          <p
                            className="mt-0.5 text-[11px]"
                            style={{ color: 'var(--color-text-muted)' }}
                          >
                            {isBuiltinClaude
                              ? 'Always on — root configured in General settings'
                              : isDetectionOnly
                                ? 'Not implemented — root presence only'
                                : isJsonlContainer
                                  ? containerText
                                  : isSyntheticRoot
                                    ? `Always active while a JSONL root override is set — ${descriptor.projectCount} project${descriptor.projectCount === 1 ? '' : 's'}`
                                    : `${descriptor.projectCount} project${descriptor.projectCount === 1 ? '' : 's'}`}
                          </p>
                        </div>
                        {!isBuiltinClaude &&
                          !isDetectionOnly &&
                          !isSyntheticRoot &&
                          !isJsonlContainer && (
                            <label
                              className="flex shrink-0 items-center gap-2 text-xs"
                              style={{ color: 'var(--color-text-muted)' }}
                            >
                              <input
                                type="checkbox"
                                checked={enabled}
                                disabled={saving}
                                onChange={(event) => toggle(descriptor.id, event.target.checked)}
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
                            onChange={(event) =>
                              setDrafts((previous) => ({
                                ...previous,
                                [descriptor.id]: event.target.value,
                              }))
                            }
                            onBlur={() => commitRoot(descriptor.id)}
                            spellCheck={false}
                            className="min-w-0 flex-1 rounded border px-2 py-1 text-[11px] outline-none"
                            style={{
                              borderColor: 'var(--color-border)',
                              backgroundColor: 'var(--color-surface-raised)',
                              color: 'var(--color-text)',
                            }}
                          />
                          <button
                            onClick={() => resetRoot(descriptor.id)}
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
                              onClick={() => startEditProfile(descriptor.id.slice('jsonl:'.length))}
                              disabled={saving}
                              title="Edit profile"
                              className="rounded p-1 disabled:opacity-50"
                              style={{ color: 'var(--color-text-muted)' }}
                            >
                              <Pencil className="size-3.5" />
                            </button>
                          )}
                          <button
                            onClick={() => removeProfile(descriptor.id.slice('jsonl:'.length))}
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
                })}
              </div>
            </section>
          ))}
      </div>

      <div
        id="profile-form"
        data-prefill-from={prefillFrom ?? undefined}
        className="rounded-md border p-3"
        style={{ borderColor: 'var(--color-border)' }}
      >
        <h3 className="text-xs font-medium" style={{ color: 'var(--color-text)' }}>
          {editingProfileId ? 'Edit JSON/JSONL profile' : 'Add a JSON/JSONL export folder'}
        </h3>
        <p className="mt-1 text-[11px]" style={{ color: 'var(--color-text-muted)' }}>
          Claude-shaped JSONL works with no field map. Other JSON/JSONL shapes are read by
          describing their fields below — no code changes.
        </p>
        {prefillFrom && (
          <p className="mt-1 text-[11px] text-amber-400" data-prefill-note>
            Prefilled from {prefillFrom}. Pick the matching format before adding — a detected root
            does not promise any particular shape.
          </p>
        )}
        <div className="mt-2 grid grid-cols-3 gap-2">
          <input
            type="text"
            value={profileId}
            onChange={(event) => setProfileId(event.target.value)}
            placeholder="id (e.g. aider)"
            spellCheck={false}
            className="rounded border px-2 py-1 text-[11px] outline-none"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          />
          <input
            type="text"
            value={profileName}
            onChange={(event) => setProfileName(event.target.value)}
            placeholder="Display name"
            className="rounded border px-2 py-1 text-[11px] outline-none"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          />
          <input
            type="text"
            value={profileRoot}
            onChange={(event) => setProfileRoot(event.target.value)}
            placeholder="Absolute folder"
            spellCheck={false}
            className="rounded border px-2 py-1 text-[11px] outline-none"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          />
        </div>
        <div className="mt-2 grid grid-cols-3 gap-2">
          <select
            value={profileFormat}
            onChange={(event) =>
              setProfileFormat(event.target.value as 'claude' | 'jsonl' | 'json')
            }
            className="rounded border px-2 py-1 text-[11px] outline-none"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          >
            <option value="claude">Claude-shaped JSONL</option>
            <option value="jsonl">Mapped JSONL lines</option>
            <option value="json">JSON session files</option>
          </select>
          <input
            type="text"
            value={profileRecordsPath}
            onChange={(event) => setProfileRecordsPath(event.target.value)}
            placeholder="Records path (json only, e.g. turns)"
            disabled={profileFormat !== 'json'}
            spellCheck={false}
            className="rounded border px-2 py-1 text-[11px] outline-none disabled:opacity-50"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          />
          <select
            value={profileGrouping}
            onChange={(event) => setProfileGrouping(event.target.value as 'file' | 'field')}
            disabled={profileFormat === 'claude'}
            className="rounded border px-2 py-1 text-[11px] outline-none disabled:opacity-50"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          >
            <option value="file">One session per file</option>
            <option value="field">Group by session id</option>
          </select>
        </div>
        {profileFormat !== 'claude' && (
          <textarea
            value={profileFieldMap}
            onChange={(event) => setProfileFieldMap(event.target.value)}
            placeholder='{"sessionId":"meta.thread","timestamp":"ts","role":"speaker","text":"message.text"}'
            spellCheck={false}
            rows={4}
            className="mt-2 w-full rounded border px-2 py-1 font-mono text-[10px] outline-none"
            style={{
              borderColor: 'var(--color-border)',
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text)',
            }}
          />
        )}
        <div className="mt-2 flex items-center gap-2">
          <button
            onClick={addProfile}
            disabled={saving}
            className="flex items-center gap-1.5 rounded px-2 py-1 text-[11px] disabled:opacity-50"
            style={{
              backgroundColor: 'var(--color-surface-raised)',
              color: 'var(--color-text-secondary)',
            }}
          >
            {editingProfileId ? (
              <Pencil className="size-3.5" />
            ) : (
              <FolderPlus className="size-3.5" />
            )}
            {editingProfileId ? 'Save profile' : 'Add folder'}
          </button>
          {(editingProfileId || prefillFrom) && (
            <button
              onClick={resetProfileForm}
              disabled={saving}
              className="rounded px-2 py-1 text-[11px] disabled:opacity-50"
              style={{ color: 'var(--color-text-muted)' }}
            >
              Cancel
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
