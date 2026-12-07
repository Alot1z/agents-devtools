/**
 * Pure config normalization helpers.
 *
 * Kept outside ConfigManager so the persisted-shape rules can be tested without
 * constructing the singleton (which reads the user's config file).
 */

import { HARNESS_JSONL_FIELD_MAP_KEYS } from '@shared/types/harness';
import * as path from 'path';

import type { HarnessesConfig } from '@main/harness';
import type { HarnessJsonlFieldMap } from '@shared/types/harness';

const HARNESS_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/;
const HARNESS_PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;

/** Absolute-only root, trailing separators removed; null means adapter default. */
export function normalizeConfiguredClaudeRootPath(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }

  const normalized = path.normalize(trimmed);
  if (!path.isAbsolute(normalized)) {
    return null;
  }

  const resolved = path.resolve(normalized);
  const root = path.parse(resolved).root;
  if (resolved === root) {
    return resolved;
  }
  let end = resolved.length;
  while (end > root.length) {
    const char = resolved[end - 1];
    if (char !== '/' && char !== '\\') {
      break;
    }
    end--;
  }

  return resolved.slice(0, end);
}

/** Absolute-only harness root; null means adapter default. */
export function normalizeConfiguredHarnessRoot(value: unknown): string | null {
  return normalizeConfiguredClaudeRootPath(value);
}

function normalizeJsonlFieldMap(value: unknown): HarnessJsonlFieldMap | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return undefined;
  }
  const source = value as Record<string, unknown>;
  const fieldMap: HarnessJsonlFieldMap = {};
  for (const key of HARNESS_JSONL_FIELD_MAP_KEYS) {
    const entry = source[key];
    if (typeof entry === 'string' && entry.trim()) {
      fieldMap[key] = entry.trim();
    }
  }
  if (typeof source.roleMap === 'object' && source.roleMap !== null && !Array.isArray(source.roleMap)) {
    const roleMap: Record<string, string> = {};
    for (const [alias, role] of Object.entries(source.roleMap as Record<string, unknown>)) {
      if (typeof role === 'string' && ['user', 'assistant', 'system'].includes(role)) {
        roleMap[alias] = role;
      }
    }
    if (Object.keys(roleMap).length > 0) {
      fieldMap.roleMap = roleMap;
    }
  }
  return Object.keys(fieldMap).length > 0 ? fieldMap : undefined;
}

/** Validates/repairs the persisted `harnesses` section. */
export function normalizeHarnessesConfig(value: unknown): HarnessesConfig {
  const result: HarnessesConfig = { enabled: {}, roots: {}, profiles: [] };
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return result;
  }

  const raw = value as Record<string, unknown>;

  if (typeof raw.enabled === 'object' && raw.enabled !== null && !Array.isArray(raw.enabled)) {
    for (const [key, entry] of Object.entries(raw.enabled as Record<string, unknown>)) {
      if (HARNESS_ID_PATTERN.test(key) && typeof entry === 'boolean') {
        result.enabled[key] = entry;
      }
    }
  }

  if (typeof raw.roots === 'object' && raw.roots !== null && !Array.isArray(raw.roots)) {
    for (const [key, entry] of Object.entries(raw.roots as Record<string, unknown>)) {
      if (!HARNESS_ID_PATTERN.test(key)) {
        continue;
      }
      const normalized = normalizeConfiguredHarnessRoot(entry);
      if (normalized) {
        result.roots[key] = normalized;
      }
    }
  }

  if (Array.isArray(raw.profiles)) {
    const seen = new Set<string>();
    for (const entry of raw.profiles) {
      if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) {
        continue;
      }
      const profile = entry as Record<string, unknown>;
      const id = typeof profile.id === 'string' ? profile.id.trim().toLowerCase() : '';
      const name = typeof profile.name === 'string' ? profile.name.trim().slice(0, 80) : '';
      const rootPath = normalizeConfiguredHarnessRoot(profile.rootPath);
      if (!HARNESS_PROFILE_ID_PATTERN.test(id) || seen.has(id) || !name || !rootPath) {
        continue;
      }
      const normalized: HarnessesConfig['profiles'][number] = { id, name, rootPath };
      const format = typeof profile.format === 'string' ? profile.format : undefined;
      if (format === 'claude' || format === 'jsonl' || format === 'json') {
        normalized.format = format;
      }
      if (typeof profile.recordsPath === 'string' && profile.recordsPath.trim()) {
        normalized.recordsPath = profile.recordsPath.trim();
      }
      if (profile.sessionGrouping === 'file' || profile.sessionGrouping === 'field') {
        normalized.sessionGrouping = profile.sessionGrouping;
      }
      const fieldMap = normalizeJsonlFieldMap(profile.fieldMap);
      if (fieldMap) {
        normalized.fieldMap = fieldMap;
      }
      if (!normalized.format && normalized.fieldMap) {
        normalized.format = 'jsonl';
      }
      if (
        normalized.format === 'claude' &&
        (normalized.fieldMap || normalized.sessionGrouping === 'field')
      ) {
        continue;
      }
      if (normalized.format === 'json' && !normalized.recordsPath) {
        continue;
      }
      if (
        (normalized.format === 'jsonl' || normalized.format === 'json') &&
        !normalized.fieldMap
      ) {
        continue;
      }
      if (normalized.sessionGrouping === 'field' && !normalized.fieldMap?.sessionId) {
        continue;
      }
      seen.add(id);
      result.profiles.push(normalized);
    }
  }

  return result;
}