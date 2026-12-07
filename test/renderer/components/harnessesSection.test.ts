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

const PROFILE = {
  id: 'acme',
  name: 'Acme exports',
  rootPath: '/tmp/acme',
  format: 'jsonl' as const,
  fieldMap: { role: 'speaker', text: 'body', sessionId: 'thread' },
};

function inputValue(input: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  const prototype =
    input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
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
        id: 'jsonl',
        name: 'JSONL exports',
        kind: 'store',
        root: '/tmp/harness-exports',
        enabled: true,
        available: true,
        projectCount: 7,
        detail: 'user-configured folders of Claude-shaped JSONL',
      } satisfies HarnessDescriptor,
      {
        id: 'jsonl:acme',
        name: 'Acme exports',
        kind: 'store',
        root: '/tmp/acme',
        enabled: true,
        available: true,
        projectCount: 1,
      } satisfies HarnessDescriptor,
      {
        id: 'jsonl:__root',
        name: 'JSONL exports',
        kind: 'store',
        root: '/tmp/root-override',
        enabled: true,
        available: true,
        projectCount: 1,
        detail: 'JSON/JSONL export root override',
      } satisfies HarnessDescriptor,
      {
        id: 'gemini',
        name: 'Gemini CLI',
        kind: 'detected',
        root: '/tmp/gemini',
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
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  it('renders detection-only rows without enable or root controls', async () => {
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
    await act(async () => edit!.click());

    await act(async () => {
      inputValue(byPlaceholder(container, 'Display name'), 'Unsaved rename');
    });
    const save = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save profile')
    );
    await act(async () => save!.click());
    await act(async () => {
      await Promise.resolve();
    });

    expect(mocks.updateConfig).toHaveBeenCalledTimes(1);
    expect(byPlaceholder(container, 'Display name').value).toBe('Unsaved rename');
    expect(byPlaceholder(container, 'id (e.g. aider)').value).toBe('acme');
  });

  it('renders the base JSONL container without a toggle or a misleading count', async () => {
    const row = [...container.querySelectorAll('div.rounded-md.border.p-3')].find((element) =>
      element.textContent?.includes('Container —')
    );
    expect(row).toBeDefined();
    expect(row?.textContent).toContain('each profile/root row below');
    expect(row?.textContent).not.toMatch(/\d+ projects/);
    expect(row?.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('hides the enable toggle on the synthetic JSONL root-override row', async () => {
    const row = [...container.querySelectorAll('div.rounded-md.border.p-3')].find((element) =>
      element.textContent?.includes('root override')
    );
    expect(row).toBeDefined();
    expect(row?.textContent).toContain('Always active while a JSONL root override is set — 1 project');
    expect(row?.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it('clears the old enable flag when a profile id is renamed', async () => {
    const edit = container.querySelector<HTMLButtonElement>('button[title="Edit profile"]');
    expect(edit).not.toBeNull();
    await act(async () => edit!.click());

    await act(async () => {
      inputValue(byPlaceholder(container, 'id (e.g. aider)'), 'acme-renamed');
    });
    const save = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save profile')
    );
    await act(async () => save!.click());
    await act(async () => {
      await Promise.resolve();
    });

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
    await act(async () => edit!.click());

    expect(byPlaceholder(container, 'id (e.g. aider)').value).toBe('acme');
    expect(byPlaceholder(container, 'Display name').value).toBe('Acme exports');
    expect(byPlaceholder(container, 'Absolute folder').value).toBe('/tmp/acme');
    expect(container.querySelector('textarea')?.value).toContain('"speaker"');

    await act(async () => {
      inputValue(byPlaceholder(container, 'Display name'), 'Acme renamed');
    });
    const save = [...container.querySelectorAll('button')].find((button) =>
      button.textContent?.includes('Save profile')
    );
    expect(save).toBeDefined();
    await act(async () => save!.click());
    await act(async () => {
      await Promise.resolve();
    });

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