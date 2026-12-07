import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { AppConfig } from '@renderer/types/data';
import type { HarnessDescriptor } from '@shared/types';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  updateConfig: vi.fn(),
  fetchProjects: vi.fn(),
  fetchRepositoryGroups: vi.fn(),
}));

vi.mock('@renderer/api', () => ({
  api: { harnesses: { list: mocks.list } },
}));

vi.mock('@renderer/store', () => ({
  useStore: {
    getState: () => ({
      fetchProjects: mocks.fetchProjects,
      fetchRepositoryGroups: mocks.fetchRepositoryGroups,
    }),
  },
}));

import { HarnessesSection } from '@renderer/components/settings/sections/HarnessesSection';
import { containerSummary } from '@renderer/utils/harnessContainer';

const PROFILE = {
  id: 'acme',
  name: 'Acme exports',
  rootPath: '/fixtures/acme',
  format: 'jsonl' as const,
  fieldMap: { role: 'speaker', text: 'body', sessionId: 'thread' },
};

/**
 * Lets React flush effects and pending promise callbacks inside `act`.
 *
 * `act` is typed to return void for a synchronous callback, so an async
 * callback that never awaits is both a lint error and a weak flush; yielding
 * once explicitly keeps the same behaviour the tests were written against.
 */
async function flush(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
  });
}

function inputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype =
    input instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

function byPlaceholder(container: HTMLElement, placeholder: string): HTMLInputElement {
  const input = [...container.querySelectorAll('input')].find(
    (element) => element.placeholder === placeholder
  );
  if (!input) {
    throw new Error(`No input with placeholder ${placeholder}`);
  }
  return input;
}

describe('HarnessesSection profile editing', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    mocks.list.mockResolvedValue([
      {
        id: 'claude',
        name: 'Claude Code',
        kind: 'files',
        root: '/fixtures/claude',
        enabled: true,
        available: true,
        projectCount: 3,
      } satisfies HarnessDescriptor,
      {
        id: 'jsonl',
        name: 'JSONL exports',
        kind: 'container',
        root: '/fixtures/harness-exports',
        enabled: true,
        available: true,
        projectCount: 7,
        detail: 'user-configured folders of Claude-shaped JSONL',
      } satisfies HarnessDescriptor,
      {
        id: 'jsonl:acme',
        name: 'Acme exports',
        kind: 'store',
        root: '/fixtures/acme',
        enabled: true,
        available: true,
        projectCount: 1,
      } satisfies HarnessDescriptor,
      {
        id: 'jsonl:__root',
        name: 'JSONL exports',
        kind: 'store',
        root: '/fixtures/root-override',
        enabled: true,
        available: true,
        projectCount: 1,
        detail: 'JSON/JSONL export root override',
      } satisfies HarnessDescriptor,
      {
        id: 'gemini',
        name: 'Gemini CLI',
        kind: 'detected',
        root: '/fixtures/gemini',
        enabled: true,
        available: false,
        projectCount: 0,
        detail: 'root found but sessions/ is missing; no reader yet',
      } satisfies HarnessDescriptor,
    ]);
    mocks.updateConfig.mockResolvedValue(true);

    const config = {
      harnesses: {
        enabled: { 'jsonl:acme': false },
        roots: {},
        profiles: [PROFILE],
      },
    } as unknown as AppConfig;

    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        createElement(HarnessesSection, {
          config,
          saving: false,
          updateConfig: mocks.updateConfig,
        })
      );
      await Promise.resolve();
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
      await Promise.resolve();
    });
    container.remove();
    vi.clearAllMocks();
  });

  it('renders detection-only rows without enable or root controls', () => {
    const row = [...container.querySelectorAll('div.rounded-md.border.p-3')].find((element) =>
      element.textContent?.includes('Gemini CLI')
    );
    expect(row).toBeDefined();
    expect(row?.textContent).toContain('detection only');
    expect(row?.textContent).toContain('not detected');
    expect(row?.textContent).toContain('sessions/ is missing');
    expect(row?.querySelector('input[type="checkbox"]')).toBeNull();
    expect(row?.querySelector('input[type="text"]')).toBeNull();
  });

  it('keeps an edited profile in the form when the save fails', async () => {
    mocks.updateConfig.mockResolvedValueOnce(false);
    const edit = container.querySelector<HTMLButtonElement>('button[title="Edit profile"]');
    expect(edit).not.toBeNull();
    await act(async () => {
      edit!.click();
      await Promise.resolve();
    });

    await act(async () => {
      inputValue(byPlaceholder(container, 'Display name'), 'Unsaved rename');
      await Promise.resolve();
    });
    const save = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save profile')
    );
    await act(async () => {
      save!.click();
      await Promise.resolve();
    });
    await flush();

    expect(mocks.updateConfig).toHaveBeenCalledTimes(1);
    expect(byPlaceholder(container, 'Display name').value).toBe('Unsaved rename');
    expect(byPlaceholder(container, 'id (e.g. aider)').value).toBe('acme');
  });

  it('renders the base JSONL container without a toggle or a misleading count', () => {
    const row = [...container.querySelectorAll('div.rounded-md.border.p-3')].find((element) =>
      element.textContent?.includes('Container —')
    );
    expect(row).toBeDefined();
    expect(row?.textContent).toContain('each profile/root row below');
    expect((row?.textContent ?? '').includes(' projects')).toBe(false);
    expect(row?.querySelector('input[type="checkbox"]')).toBeNull();

    // A container groups profile rows and owns no root, so it must not claim
    // the `store` transport badge.
    const badge = row?.querySelector('[data-kind]');
    expect(badge?.getAttribute('data-kind')).toBe('container');
    expect(badge?.textContent?.trim()).toBe('container');
    expect(badge?.textContent?.trim()).not.toBe('store');
    expect(row?.textContent).toContain('1 profile');
  });

  it('derives each row badge from its kind, with no fallback kind', () => {
    const badges = [...container.querySelectorAll('[data-kind]')].map((badge) => [
      badge.getAttribute('data-kind'),
      badge.textContent?.trim(),
    ]);

    expect(badges).toEqual([
      ['files', 'JSONL tree'],
      ['container', 'container'],
      ['store', 'store'],
      ['store', 'store'],
      ['detected', 'detection only'],
    ]);
  });

  it('groups readable sources apart from detection-only rows', () => {
    const readable = container.querySelector('[data-group="readable"]');
    const detected = container.querySelector('[data-group="detected"]');

    expect(readable?.textContent).toContain('Claude Code');
    expect(readable?.textContent).not.toContain('Gemini CLI');
    expect(detected?.textContent).toContain('Gemini CLI');

    const headings = [...container.querySelectorAll('h3')].map((heading) =>
      heading.textContent?.trim()
    );
    expect(headings).toContain('Readable sources · 4');
    expect(headings).toContain('Detection only · 1');
  });

  it('prefills a JSON/JSONL profile from a detection-only root', async () => {
    const button = container.querySelector<HTMLButtonElement>(
      'button[title="Prefill a JSON/JSONL profile from this root"]'
    );
    expect(button).not.toBeNull();
    await act(async () => {
      button!.click();
      await Promise.resolve();
    });

    expect(byPlaceholder(container, 'id (e.g. aider)').value).toBe('gemini');
    expect(byPlaceholder(container, 'Display name').value).toBe('Gemini CLI exports');
    expect(byPlaceholder(container, 'Absolute folder').value).toBe('/fixtures/gemini');
    expect(container.querySelector('[data-prefill-note]')?.textContent).toContain(
      'Prefilled from Gemini CLI'
    );
    expect(container.querySelector('#profile-form')?.getAttribute('data-prefill-from')).toBe(
      'Gemini CLI'
    );

    // A prefilled draft is dismissible without saving (the same control an
    // edited profile has), so nothing is left half-filled in the form.
    const cancel = [...container.querySelectorAll('button')].find(
      (button) => button.textContent?.trim() === 'Cancel'
    );
    expect(cancel).toBeDefined();
    await act(async () => {
      cancel!.click();
      await Promise.resolve();
    });

    expect(byPlaceholder(container, 'id (e.g. aider)').value).toBe('');
    expect(byPlaceholder(container, 'Absolute folder').value).toBe('');
    expect(container.querySelector('[data-prefill-note]')).toBeNull();
  });

  it('summarizes the JSONL container honestly', () => {
    expect(containerSummary(0, 0)).toBe('Container — no profiles yet; add one below');
    expect(containerSummary(1, 1)).toContain('1 profile');
    expect(containerSummary(1, 1)).not.toContain('available');
    expect(containerSummary(2, 1)).toContain('2 profiles (1 available)');
  });

  it('hides the enable toggle on the synthetic JSONL root-override row', () => {
    const row = [...container.querySelectorAll('div.rounded-md.border.p-3')].find((element) =>
      element.textContent?.includes('root override')
    );
    expect(row).toBeDefined();
    expect(row?.textContent).toContain(
      'Always active while a JSONL root override is set — 1 project'
    );
    expect(row?.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('clears the old enable flag when a profile id is renamed', async () => {
    const edit = container.querySelector<HTMLButtonElement>('button[title="Edit profile"]');
    expect(edit).not.toBeNull();
    await act(async () => {
      edit!.click();
      await Promise.resolve();
    });

    await act(async () => {
      inputValue(byPlaceholder(container, 'id (e.g. aider)'), 'acme-renamed');
      await Promise.resolve();
    });
    const save = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save profile')
    );
    await act(async () => {
      save!.click();
      await Promise.resolve();
    });
    await flush();

    expect(mocks.updateConfig).toHaveBeenCalledTimes(1);
    const [, data] = mocks.updateConfig.mock.calls[0] as [
      string,
      { enabled: Record<string, boolean>; profiles: unknown[] },
    ];
    expect(data.profiles[0]).toMatchObject({ id: 'acme-renamed' });
    expect(data.enabled).not.toHaveProperty('jsonl:acme');
    expect(data.enabled).not.toHaveProperty('jsonl:acme-renamed');
  });

  it('prefills an existing profile and saves it by its original id', async () => {
    const edit = container.querySelector<HTMLButtonElement>('button[title="Edit profile"]');
    expect(edit).not.toBeNull();
    await act(async () => {
      edit!.click();
      await Promise.resolve();
    });

    expect(byPlaceholder(container, 'id (e.g. aider)').value).toBe('acme');
    expect(byPlaceholder(container, 'Display name').value).toBe('Acme exports');
    expect(byPlaceholder(container, 'Absolute folder').value).toBe('/fixtures/acme');
    expect(container.querySelector('textarea')?.value).toContain('"speaker"');

    await act(async () => {
      inputValue(byPlaceholder(container, 'Display name'), 'Acme renamed');
      await Promise.resolve();
    });
    const save = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save profile')
    );
    expect(save).toBeDefined();
    await act(async () => {
      save!.click();
      await Promise.resolve();
    });
    await flush();

    expect(mocks.updateConfig).toHaveBeenCalledTimes(1);
    const [section, data] = mocks.updateConfig.mock.calls[0] as [string, { profiles: unknown[] }];
    expect(section).toBe('harnesses');
    expect(data.profiles).toHaveLength(1);
    expect(data.profiles[0]).toMatchObject({
      id: 'acme',
      name: 'Acme renamed',
      format: 'jsonl',
      fieldMap: { role: 'speaker', text: 'body', sessionId: 'thread' },
    });
    expect(mocks.fetchProjects).toHaveBeenCalled();
  });
});
