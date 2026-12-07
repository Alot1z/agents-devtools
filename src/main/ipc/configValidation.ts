/**
 * Runtime validation for config:update IPC payloads.
 * Prevents invalid/unknown data from mutating persisted config.
 */

import { HARNESS_JSONL_FIELD_MAP_KEYS } from '@shared/types/harness';
import * as path from 'path';

import type {
  AppConfig,
  DisplayConfig,
  GeneralConfig,
  HttpServerConfig,
  NotificationConfig,
  NotificationTrigger,
  SshPersistConfig,
} from '../services';

type ConfigSection = keyof AppConfig;

interface ValidationSuccess<K extends ConfigSection> {
  valid: true;
  section: K;
  data: Partial<AppConfig[K]>;
}

interface ValidationFailure {
  valid: false;
  error: string;
}

export type ConfigUpdateValidationResult =
  | ValidationSuccess<'notifications'>
  | ValidationSuccess<'general'>
  | ValidationSuccess<'display'>
  | ValidationSuccess<'httpServer'>
  | ValidationSuccess<'ssh'>
  | ValidationSuccess<'harnesses'>
  | ValidationFailure;

const VALID_SECTIONS = new Set<ConfigSection>([
  'notifications',
  'general',
  'display',
  'httpServer',
  'ssh',
  'harnesses',
]);
const MAX_SNOOZE_MINUTES = 24 * 60;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isValidTrigger(trigger: unknown): trigger is NotificationTrigger {
  if (!isPlainObject(trigger)) {
    return false;
  }

  if (typeof trigger.id !== 'string' || trigger.id.trim().length === 0) {
    return false;
  }

  if (typeof trigger.name !== 'string' || trigger.name.trim().length === 0) {
    return false;
  }

  if (typeof trigger.enabled !== 'boolean') {
    return false;
  }

  if (
    trigger.contentType !== 'tool_result' &&
    trigger.contentType !== 'tool_use' &&
    trigger.contentType !== 'thinking' &&
    trigger.contentType !== 'text'
  ) {
    return false;
  }

  if (
    trigger.mode !== 'error_status' &&
    trigger.mode !== 'content_match' &&
    trigger.mode !== 'token_threshold'
  ) {
    return false;
  }

  return true;
}

function validateNotificationsSection(
  data: unknown
): ValidationSuccess<'notifications'> | ValidationFailure {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'notifications update must be an object' };
  }

  const allowedKeys: (keyof NotificationConfig)[] = [
    'enabled',
    'soundEnabled',
    'includeSubagentErrors',
    'ignoredRegex',
    'ignoredRepositories',
    'snoozedUntil',
    'snoozeMinutes',
    'triggers',
  ];

  const result: Partial<NotificationConfig> = {};

  for (const [key, value] of Object.entries(data)) {
    if (!allowedKeys.includes(key as keyof NotificationConfig)) {
      return {
        valid: false,
        error: `notifications.${key} is not supported via config:update`,
      };
    }

    switch (key as keyof NotificationConfig) {
      case 'enabled':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `notifications.${key} must be a boolean` };
        }
        result.enabled = value;
        break;
      case 'soundEnabled':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `notifications.${key} must be a boolean` };
        }
        result.soundEnabled = value;
        break;
      case 'includeSubagentErrors':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `notifications.${key} must be a boolean` };
        }
        result.includeSubagentErrors = value;
        break;
      case 'ignoredRegex':
        if (!isStringArray(value)) {
          return { valid: false, error: `notifications.${key} must be a string[]` };
        }
        result.ignoredRegex = value;
        break;
      case 'ignoredRepositories':
        if (!isStringArray(value)) {
          return { valid: false, error: `notifications.${key} must be a string[]` };
        }
        result.ignoredRepositories = value;
        break;
      case 'snoozedUntil':
        if (value !== null && !isFiniteNumber(value)) {
          return { valid: false, error: 'notifications.snoozedUntil must be a number or null' };
        }
        if (typeof value === 'number' && value < 0) {
          return { valid: false, error: 'notifications.snoozedUntil must be >= 0' };
        }
        result.snoozedUntil = value;
        break;
      case 'snoozeMinutes':
        if (!isFiniteNumber(value) || !Number.isInteger(value)) {
          return { valid: false, error: 'notifications.snoozeMinutes must be an integer' };
        }
        if (value <= 0 || value > MAX_SNOOZE_MINUTES) {
          return {
            valid: false,
            error: `notifications.snoozeMinutes must be between 1 and ${MAX_SNOOZE_MINUTES}`,
          };
        }
        result.snoozeMinutes = value;
        break;
      case 'triggers':
        if (!Array.isArray(value) || !value.every((trigger) => isValidTrigger(trigger))) {
          return { valid: false, error: 'notifications.triggers must be a valid trigger[]' };
        }
        result.triggers = value;
        break;
      default:
        return { valid: false, error: `Unsupported notifications key: ${key}` };
    }
  }

  return {
    valid: true,
    section: 'notifications',
    data: result,
  };
}

function validateGeneralSection(data: unknown): ValidationSuccess<'general'> | ValidationFailure {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'general update must be an object' };
  }

  const allowedKeys: (keyof GeneralConfig)[] = [
    'launchAtLogin',
    'showDockIcon',
    'theme',
    'defaultTab',
    'claudeRootPath',
    'autoExpandAIGroups',
    'useNativeTitleBar',
  ];

  const result: Partial<GeneralConfig> = {};

  for (const [key, value] of Object.entries(data)) {
    if (!allowedKeys.includes(key as keyof GeneralConfig)) {
      return { valid: false, error: `general.${key} is not a valid setting` };
    }

    switch (key as keyof GeneralConfig) {
      case 'launchAtLogin':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `general.${key} must be a boolean` };
        }
        result.launchAtLogin = value;
        break;
      case 'showDockIcon':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `general.${key} must be a boolean` };
        }
        result.showDockIcon = value;
        break;
      case 'theme':
        if (value !== 'dark' && value !== 'light' && value !== 'system') {
          return { valid: false, error: 'general.theme must be one of: dark, light, system' };
        }
        result.theme = value;
        break;
      case 'defaultTab':
        if (value !== 'dashboard' && value !== 'last-session') {
          return {
            valid: false,
            error: 'general.defaultTab must be one of: dashboard, last-session',
          };
        }
        result.defaultTab = value;
        break;
      case 'claudeRootPath':
        if (value === null) {
          result.claudeRootPath = null;
          break;
        }
        if (typeof value !== 'string') {
          return {
            valid: false,
            error: 'general.claudeRootPath must be an absolute path string or null',
          };
        }
        {
          const trimmed = value.trim();
          if (!trimmed) {
            result.claudeRootPath = null;
            break;
          }
          const normalized = path.normalize(trimmed);
          if (!path.isAbsolute(normalized)) {
            return {
              valid: false,
              error: 'general.claudeRootPath must be an absolute path',
            };
          }
          result.claudeRootPath = path.resolve(normalized);
        }
        break;
      case 'autoExpandAIGroups':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `general.${key} must be a boolean` };
        }
        result.autoExpandAIGroups = value;
        break;
      case 'useNativeTitleBar':
        if (typeof value !== 'boolean') {
          return { valid: false, error: `general.${key} must be a boolean` };
        }
        result.useNativeTitleBar = value;
        break;
      default:
        return { valid: false, error: `Unsupported general key: ${key}` };
    }
  }

  return {
    valid: true,
    section: 'general',
    data: result,
  };
}

function validateDisplaySection(data: unknown): ValidationSuccess<'display'> | ValidationFailure {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'display update must be an object' };
  }

  const allowedKeys: (keyof DisplayConfig)[] = [
    'showTimestamps',
    'compactMode',
    'syntaxHighlighting',
    'keepContextNavExpanded',
  ];

  const result: Partial<DisplayConfig> = {};

  for (const [key, value] of Object.entries(data)) {
    if (!allowedKeys.includes(key as keyof DisplayConfig)) {
      return { valid: false, error: `display.${key} is not a valid setting` };
    }

    if (typeof value !== 'boolean') {
      return { valid: false, error: `display.${key} must be a boolean` };
    }

    result[key as keyof DisplayConfig] = value;
  }

  return {
    valid: true,
    section: 'display',
    data: result,
  };
}

function validateHttpServerSection(
  data: unknown
): ValidationSuccess<'httpServer'> | ValidationFailure {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'httpServer update must be an object' };
  }

  const allowedKeys: (keyof HttpServerConfig)[] = ['enabled', 'port'];
  const result: Partial<HttpServerConfig> = {};

  for (const [key, value] of Object.entries(data)) {
    if (!allowedKeys.includes(key as keyof HttpServerConfig)) {
      return { valid: false, error: `httpServer.${key} is not a valid setting` };
    }

    switch (key as keyof HttpServerConfig) {
      case 'enabled':
        if (typeof value !== 'boolean') {
          return { valid: false, error: 'httpServer.enabled must be a boolean' };
        }
        result.enabled = value;
        break;
      case 'port':
        if (!isFiniteNumber(value) || !Number.isInteger(value) || value < 1024 || value > 65535) {
          return {
            valid: false,
            error: 'httpServer.port must be an integer between 1024 and 65535',
          };
        }
        result.port = value;
        break;
      default:
        return { valid: false, error: `Unsupported httpServer key: ${key}` };
    }
  }

  return {
    valid: true,
    section: 'httpServer',
    data: result,
  };
}

function isValidSshProfile(profile: unknown): boolean {
  if (!isPlainObject(profile)) return false;
  if (typeof profile.id !== 'string' || profile.id.trim().length === 0) return false;
  if (typeof profile.name !== 'string') return false;
  if (typeof profile.host !== 'string') return false;
  if (typeof profile.port !== 'number') return false;
  if (typeof profile.username !== 'string') return false;
  // Accept current values plus legacy ('auto', 'agent', 'privateKey') so older
  // configs round-trip; legacy values are normalized to 'sshConfig' on read.
  const validMethods = ['password', 'sshConfig', 'auto', 'agent', 'privateKey'];
  if (!validMethods.includes(profile.authMethod as string)) return false;
  return true;
}

function validateSshSection(data: unknown): ValidationSuccess<'ssh'> | ValidationFailure {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'ssh update must be an object' };
  }

  const allowedKeys: (keyof SshPersistConfig)[] = [
    'lastConnection',
    'autoReconnect',
    'profiles',
    'lastActiveContextId',
  ];

  const result: Partial<SshPersistConfig> = {};

  for (const [key, value] of Object.entries(data)) {
    if (!allowedKeys.includes(key as keyof SshPersistConfig)) {
      return { valid: false, error: `ssh.${key} is not a valid setting` };
    }

    switch (key as keyof SshPersistConfig) {
      case 'autoReconnect':
        if (typeof value !== 'boolean') {
          return { valid: false, error: 'ssh.autoReconnect must be a boolean' };
        }
        result.autoReconnect = value;
        break;
      case 'lastActiveContextId':
        if (typeof value !== 'string') {
          return { valid: false, error: 'ssh.lastActiveContextId must be a string' };
        }
        result.lastActiveContextId = value;
        break;
      case 'lastConnection':
        if (value !== null && !isPlainObject(value)) {
          return { valid: false, error: 'ssh.lastConnection must be an object or null' };
        }
        result.lastConnection = value as SshPersistConfig['lastConnection'];
        break;
      case 'profiles':
        if (!Array.isArray(value) || !value.every(isValidSshProfile)) {
          return { valid: false, error: 'ssh.profiles must be a valid profile array' };
        }
        result.profiles = value as SshPersistConfig['profiles'];
        break;
      default:
        return { valid: false, error: `Unsupported ssh key: ${key}` };
    }
  }

  return { valid: true, section: 'ssh', data: result };
}

const HARNESS_ID_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9:_-]{0,79}$/;
const HARNESS_PROFILE_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,39}$/;
const JSONL_FORMATS = new Set(['claude', 'jsonl', 'json']);
const JSONL_SESSION_GROUPING = new Set(['file', 'field']);
const JSONL_FIELD_MAP_KEYS = new Set<string>([
  ...HARNESS_JSONL_FIELD_MAP_KEYS,
  'roleMap',
]);

function validateHarnessesSection(
  data: unknown
): ValidationSuccess<'harnesses'> | ValidationFailure {
  if (!isPlainObject(data)) {
    return { valid: false, error: 'harnesses update must be an object' };
  }

  const allowedKeys = ['enabled', 'roots', 'profiles'];
  const result: Partial<AppConfig['harnesses']> = {};

  for (const [key, value] of Object.entries(data)) {
    if (!allowedKeys.includes(key)) {
      return { valid: false, error: `harnesses.${key} is not a valid setting` };
    }

    if (key === 'enabled') {
      if (!isPlainObject(value)) {
        return { valid: false, error: 'harnesses.enabled must be an object' };
      }
      const enabled: Record<string, boolean> = {};
      for (const [id, flag] of Object.entries(value)) {
        if (!HARNESS_ID_PATTERN.test(id)) {
          return { valid: false, error: `Invalid harness id: ${id}` };
        }
        if (typeof flag !== 'boolean') {
          return { valid: false, error: `harnesses.enabled.${id} must be a boolean` };
        }
        enabled[id] = flag;
      }
      result.enabled = enabled;
      continue;
    }

    if (key === 'roots') {
      if (!isPlainObject(value)) {
        return { valid: false, error: 'harnesses.roots must be an object' };
      }
      const roots: Record<string, string | null> = {};
      for (const [id, rootPath] of Object.entries(value)) {
        if (!HARNESS_ID_PATTERN.test(id)) {
          return { valid: false, error: `Invalid harness id: ${id}` };
        }
        if (rootPath === null || rootPath === undefined || rootPath === '') {
          roots[id] = null;
          continue;
        }
        if (typeof rootPath !== 'string' || !path.isAbsolute(rootPath)) {
          return { valid: false, error: `harnesses.roots.${id} must be an absolute path` };
        }
        roots[id] = path.normalize(rootPath.trim());
      }
      result.roots = roots;
      continue;
    }

    // profiles
    if (!Array.isArray(value)) {
      return { valid: false, error: 'harnesses.profiles must be an array' };
    }
    const profiles: AppConfig['harnesses']['profiles'] = [];
    const seen = new Set<string>();
    for (const entry of value) {
      if (!isPlainObject(entry)) {
        return { valid: false, error: 'Each harness profile must be an object' };
      }
      const id = typeof entry.id === 'string' ? entry.id.trim().toLowerCase() : '';
      const name = typeof entry.name === 'string' ? entry.name.trim() : '';
      if (!HARNESS_PROFILE_ID_PATTERN.test(id)) {
        return { valid: false, error: 'Profile id must be lowercase letters, digits or dashes' };
      }
      if (seen.has(id)) {
        return { valid: false, error: `Duplicate harness profile id: ${id}` };
      }
      if (!name) {
        return { valid: false, error: 'Profile name is required' };
      }
      if (typeof entry.rootPath !== 'string' || !path.isAbsolute(entry.rootPath.trim())) {
        return { valid: false, error: `Profile ${id} rootPath must be an absolute path` };
      }

      const profile: AppConfig['harnesses']['profiles'][number] = {
        id,
        name: name.slice(0, 80),
        rootPath: path.normalize(entry.rootPath.trim()),
      };

      if (entry.format !== undefined) {
        if (typeof entry.format !== 'string' || !JSONL_FORMATS.has(entry.format)) {
          return { valid: false, error: `Profile ${id} format must be claude, jsonl or json` };
        }
        profile.format = entry.format as 'claude' | 'jsonl' | 'json';
      }

      if (entry.recordsPath !== undefined) {
        if (typeof entry.recordsPath !== 'string' || !entry.recordsPath.trim()) {
          return { valid: false, error: `Profile ${id} recordsPath must be a non-empty string` };
        }
        profile.recordsPath = entry.recordsPath.trim();
      }
      if (profile.format === 'json' && !profile.recordsPath) {
        return { valid: false, error: `Profile ${id} needs recordsPath for a json format` };
      }

      if (entry.sessionGrouping !== undefined) {
        if (
          typeof entry.sessionGrouping !== 'string' ||
          !JSONL_SESSION_GROUPING.has(entry.sessionGrouping)
        ) {
          return { valid: false, error: `Profile ${id} sessionGrouping must be file or field` };
        }
        profile.sessionGrouping = entry.sessionGrouping as 'file' | 'field';
      }

      if (entry.fieldMap !== undefined) {
        if (!isPlainObject(entry.fieldMap)) {
          return { valid: false, error: `Profile ${id} fieldMap must be an object` };
        }
        const fieldMap: NonNullable<typeof profile.fieldMap> = {};
        for (const [field, fieldValue] of Object.entries(entry.fieldMap)) {
          if (!JSONL_FIELD_MAP_KEYS.has(field)) {
            return { valid: false, error: `Profile ${id} has an unknown fieldMap key: ${field}` };
          }
          if (field === 'roleMap') {
            if (!isPlainObject(fieldValue)) {
              return { valid: false, error: `Profile ${id} fieldMap.roleMap must be an object` };
            }
            const roleMap: Record<string, string> = {};
            for (const [alias, role] of Object.entries(fieldValue)) {
              if (typeof role !== 'string' || !['user', 'assistant', 'system'].includes(role)) {
                return {
                  valid: false,
                  error: `Profile ${id} roleMap.${alias} must be user, assistant or system`,
                };
              }
              roleMap[alias] = role;
            }
            fieldMap.roleMap = roleMap;
            continue;
          }
          if (typeof fieldValue !== 'string' || !fieldValue.trim()) {
            return { valid: false, error: `Profile ${id} fieldMap.${field} must be a field path` };
          }
          fieldMap[field as Exclude<keyof NonNullable<typeof profile.fieldMap>, 'roleMap'>] =
            fieldValue.trim();
        }
        profile.fieldMap = fieldMap;
      }

      if (profile.format === 'claude' && profile.fieldMap) {
        return {
          valid: false,
          error: `Profile ${id} format=claude cannot use a fieldMap; use jsonl or json`,
        };
      }
      if (profile.format === 'claude' && profile.sessionGrouping === 'field') {
        return {
          valid: false,
          error: `Profile ${id} format=claude cannot group by field`,
        };
      }
      if (!profile.format && profile.fieldMap) {
        profile.format = 'jsonl';
      }
      if ((profile.format === 'jsonl' || profile.format === 'json') && !profile.fieldMap) {
        return { valid: false, error: `Profile ${id} needs a fieldMap for a custom format` };
      }
      if (profile.sessionGrouping === 'field' && !profile.fieldMap?.sessionId) {
        return {
          valid: false,
          error: `Profile ${id} sessionGrouping=field needs fieldMap.sessionId`,
        };
      }

      seen.add(id);
      profiles.push(profile);
    }
    result.profiles = profiles;
  }

  return { valid: true, section: 'harnesses', data: result };
}

export function validateConfigUpdatePayload(
  section: unknown,
  data: unknown
): ConfigUpdateValidationResult {
  if (typeof section !== 'string' || !VALID_SECTIONS.has(section as ConfigSection)) {
    return {
      valid: false,
      error: 'Section must be one of: notifications, general, display, httpServer, ssh, harnesses',
    };
  }

  switch (section as ConfigSection) {
    case 'notifications':
      return validateNotificationsSection(data);
    case 'general':
      return validateGeneralSection(data);
    case 'display':
      return validateDisplaySection(data);
    case 'httpServer':
      return validateHttpServerSection(data);
    case 'ssh':
      return validateSshSection(data);
    case 'harnesses':
      return validateHarnessesSection(data);
    default:
      return { valid: false, error: 'Invalid section' };
  }
}
