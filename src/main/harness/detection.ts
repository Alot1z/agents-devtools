/**
 * Detection-only probes for harnesses the app cannot read yet.
 *
 * These probes answer one question: does a known local root directory exist?
 * They never list session contents and never claim a supported message format.
 * Settings shows the result as "detection only" so an installed harness is
 * visible without pretending its sessions can be opened.
 *
 * Roots are read-only and may be overridden with the harness-specific env
 * variables below (useful in containers and in tests).
 */

import * as fs from 'fs';
import * as path from 'path';

import { getHomeDir } from './paths';

export interface HarnessProbeResult {
  /** Stable id (`gemini`, `continue`, `opencode`, `deepseek`) */
  id: string;
  /** Display name */
  name: string;
  /** First existing candidate, or the conventional default when none exist */
  root: string;
  /** Whether the session-bearing location was found */
  detected: boolean;
  /** Human-readable explanation for the Settings row */
  detail: string;
}

interface ProbeDefinition {
  id: string;
  name: string;
  roots: (home: string, env: NodeJS.ProcessEnv) => string[];
  /** Optional known session directory relative to the detected root */
  sessionSubdir?: string;
}

export interface ProbeOptions {
  home?: string;
  env?: NodeJS.ProcessEnv;
  /** Injectable for fixture tests; defaults to a directory stat */
  isDirectory?: (candidate: string) => boolean;
}

function absolute(value: string | undefined, home: string): string | null {
  if (typeof value !== 'string' || !value.trim()) {
    return null;
  }
  const expanded = value.trim().startsWith('~')
    ? path.join(home, value.trim().slice(1))
    : value.trim();
  return path.isAbsolute(expanded) ? path.resolve(expanded) : null;
}

function envPath(
  home: string,
  base: string | undefined,
  ...segments: string[]
): string | null {
  return base ? absolute(path.join(base, ...segments), home) : null;
}

function unique(paths: (string | null)[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of paths) {
    if (entry && !seen.has(entry)) {
      seen.add(entry);
      result.push(entry);
    }
  }
  return result;
}

const DEFINITIONS: readonly ProbeDefinition[] = [
  {
    id: 'gemini',
    name: 'Gemini CLI',
    roots: (home, env) => unique([absolute(env.GEMINI_HOME, home), path.join(home, '.gemini')]),
  },
  {
    id: 'continue',
    name: 'Continue',
    roots: (home, env) =>
      unique([absolute(env.CONTINUE_HOME, home), path.join(home, '.continue')]),
    sessionSubdir: 'sessions',
  },
  {
    id: 'opencode',
    name: 'OpenCode',
    roots: (home, env) =>
      unique([
        absolute(env.OPENCODE_HOME, home),
        envPath(home, env.XDG_DATA_HOME, 'opencode'),
        envPath(home, env.LOCALAPPDATA, 'opencode'),
        envPath(home, env.APPDATA, 'opencode'),
        path.join(home, '.local', 'share', 'opencode'),
      ]),
  },
  {
    id: 'deepseek',
    name: 'DeepSeek Harness',
    roots: (home, env) =>
      unique([
        absolute(env.DEEPSEEK_HOME, home),
        envPath(home, env.LOCALAPPDATA, 'DeepSeek'),
        envPath(home, env.LOCALAPPDATA, 'deepseek'),
        envPath(home, env.APPDATA, 'DeepSeek'),
        path.join(home, '.deepseek'),
      ]),
  },
];

/** Probes every detection-only harness. Missing roots are reported, never thrown. */
export function probeOtherHarnesses(options: ProbeOptions = {}): HarnessProbeResult[] {
  const home = options.home ?? getHomeDir();
  const env = options.env ?? process.env;
  const isDirectory =
    options.isDirectory ??
    ((candidate: string): boolean => {
      try {
        return fs.statSync(candidate).isDirectory();
      } catch {
        return false;
      }
    });

  return DEFINITIONS.map((definition) => {
    const roots = definition.roots(home, env);
    const root = roots.find((candidate) => isDirectory(candidate)) ?? roots[0] ?? home;
    const rootExists = isDirectory(root);
    const sessionPath = definition.sessionSubdir
      ? path.join(root, definition.sessionSubdir)
      : null;
    const sessionExists = sessionPath ? isDirectory(sessionPath) : undefined;
    const detected = sessionPath ? sessionExists === true : rootExists;

    let detail: string;
    if (sessionPath && rootExists && !sessionExists) {
      detail = `root found but ${definition.sessionSubdir ?? 'sessions'}/ is missing; no reader yet`;
    } else if (detected) {
      detail = `root detected at ${root}; no reader yet`;
    } else {
      detail = 'no known root found; no reader yet';
    }

    return {
      id: definition.id,
      name: definition.name,
      root,
      detected,
      detail,
    };
  });
}