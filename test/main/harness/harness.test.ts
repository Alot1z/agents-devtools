import { describe, expect, it, vi } from 'vitest';
import * as path from 'path';

import { ClaudeAdapter, claudeAdapter } from '../../../src/main/harness/ClaudeAdapter';
import { HarnessRegistry } from '../../../src/main/harness/registry';

describe('ClaudeAdapter', () => {
  it('exposes the claude identity', () => {
    expect(claudeAdapter.identity.id).toBe('claude');
    expect(claudeAdapter.identity.name).toBe('Claude Code');
  });

  it('returns the default root (~/.claude)', () => {
    const root = claudeAdapter.discoverRoot();
    expect(root).toContain('.claude');
  });

  it('maps projects/todos layout from an explicit root (behavior-identical to pathDecoder)', () => {
    const source = claudeAdapter.sessionSource('/custom/root');
    expect(source.projectsDir).toBe(path.join('/custom/root', 'projects'));
    expect(source.todosDir).toBe(path.join('/custom/root', 'todos'));
    expect(source.discovery.sessionFileExtension).toBe('.jsonl');
    expect(source.discovery.usesEncodedDirNames).toBe(true);
  });

  it('without a root, delegates to the override-aware pathDecoder getters', () => {
    const source = claudeAdapter.sessionSource();
    // Mirrors getProjectsBasePath(): <root>/projects where root is env/override driven
    expect(source.projectsDir.endsWith(path.join('.claude', 'projects'))).toBe(true);
    expect(source.todosDir.endsWith(path.join('.claude', 'todos'))).toBe(true);
  });

  it('encoding delegates to pathDecoder encode/decode semantics', () => {
    expect(claudeAdapter.sessionSource('/r').encoding.encode('/Users/u/proj')).toBe(
      '-Users-u-proj'
    );
    expect(claudeAdapter.sessionSource('/r').encoding.decode('-Users-u-proj')).toBe(
      '/Users/u/proj'
    );
  });

  it('applies a root override through setRootOverride', () => {
    // Absolute, platform-canonical path so the assertion is identical on POSIX and Windows
    const overrideRoot = path.resolve('/tmp/claude-override-test');
    expect(claudeAdapter.setRootOverride?.(overrideRoot)).toBe(true);
    const source = claudeAdapter.sessionSource();
    expect(source.projectsDir).toBe(path.join(overrideRoot, 'projects'));
    // restore default
    claudeAdapter.setRootOverride?.(null);
    expect(claudeAdapter.sessionSource().projectsDir.endsWith(path.join('.claude', 'projects'))).toBe(
      true
    );
  });

  it('fresh instances are independent', () => {
    const fresh = new ClaudeAdapter();
    expect(fresh.identity.id).toBe('claude');
  });
});

describe('HarnessRegistry', () => {
  it('has the built-in adapters registered, Claude first', () => {
    const registry = new HarnessRegistry();
    expect(registry.has('claude')).toBe(true);
    expect(registry.has('chat-on-steroids')).toBe(true);
    expect(registry.has('codex')).toBe(true);
    expect(registry.has('jsonl')).toBe(true);
    const ids = registry.listIdentities().map((identity) => identity.id);
    expect(ids).toEqual(['claude', 'codex', 'jsonl', 'chat-on-steroids']);
  });

  it('falls back to claude for unknown ids (zero behavior change)', () => {
    const registry = new HarnessRegistry();
    // Fallback is silent for unknown ids: the claude behavior contract is
    // that nothing else in the app logs or changes when the seam is present.
    const consoleWarnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const adapter = registry.get('nonexistent');
      expect(adapter.identity.id).toBe('claude');
    } finally {
      consoleWarnSpy.mockRestore();
    }
  });

  it('allows registering additional adapters without touching claude code', () => {
    const registry = new HarnessRegistry();
    // eslint-disable-next-line @typescript-eslint/no-empty-function -- synthetic adapter only, not shipped code
    const fakeSessionSource = (): Parameters<HarnessRegistry['register']>[0]['sessionSource'] =>
      (() => ({
        projectsDir: '/test-root/sessions',
        todosDir: '/test-root/tasks',
        discovery: {
          sessionFileExtension: '.json',
          usesEncodedDirNames: false,
        },
        encoding: { encode: (p: string) => p, decode: (p: string) => p },
      })) as Parameters<HarnessRegistry['register']>[0]['sessionSource'];
    const fake: Parameters<HarnessRegistry['register']>[0] = {
      identity: { id: 'testharness', name: 'Test Harness', source: 'default' },
      discoverRoot: () => '/test-root',
      sessionSource: fakeSessionSource(),
    };
    registry.register(fake);

    // Verify fake registration through the registry only; do not invoke fake directly.
    expect(registry.has('testharness')).toBe(true);
    expect(registry.listIdentities().length).toBe(5);
    expect(registry.get('testharness').identity.name).toBe('Test Harness');
    // registry.sessionSource() is lookup-only single-id (no env/root injection).
    // The registry uses the fake adapter's own sessionSource, so the returned path
    // is whatever the fake returned. The important property is that the registry
    // resolved the right adapter, not the exact separator style.
    // On this machine path.join('/test-root', 'sessions') yields \test-root\sessions,
    // so check the tail rather than a fully normalized path.
    const projectsDir = registry.sessionSource('testharness').projectsDir;
    expect(projectsDir.endsWith('/test-root/sessions') || projectsDir.endsWith('\\test-root\\sessions')).toBe(true);
    // claude unaffected
    expect(registry.get('claude').identity.id).toBe('claude');
    // Confirm builtin is still registered after an extra adapter.
    expect(registry.has('claude')).toBe(true);
  });

  it('reset restores just the builtins', () => {
    const registry = new HarnessRegistry();
    registry.reset();
    expect(registry.listIdentities().length).toBe(4);
    expect(registry.listIdentities()[0].id).toBe('claude');
  });
});

describe('env override contract (documented, not seam code)', () => {
  it('bare CLAUDE_ROOT env var is inert for the adapter — contract, not implementation', () => {
    // The seam never reads process.env.CLAUDE_ROOT; only standalone.ts applies
    // it through setClaudeBasePathOverride(). Locks the byte-identical contract.
    const previous = process.env.CLAUDE_ROOT;
    try {
      process.env.CLAUDE_ROOT = '/tmp/inert-env-root';
      expect(claudeAdapter.sessionSource().projectsDir.endsWith(path.join('.claude', 'projects'))).toBe(
        true
      );
    } finally {
      if (previous === undefined) {
        delete process.env.CLAUDE_ROOT;
      } else {
        process.env.CLAUDE_ROOT = previous;
      }
    }
  });
});
