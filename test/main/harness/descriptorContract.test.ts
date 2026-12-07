import * as fs from 'fs';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { HarnessAggregator } from '@main/services/discovery/HarnessAggregator';
import { harnessRegistry, probeOtherHarnesses } from '@main/harness';

const KNOWN_KINDS = new Set(['files', 'store', 'container', 'detected']);

function contractAggregator(): HarnessAggregator {
  return new HarnessAggregator({
    getConfig: () => ({ enabled: {}, roots: {}, profiles: [] }),
  });
}

describe('harness descriptor contract', () => {
  it('only declares a container for an adapter that produces per-row stores', () => {
    for (const adapter of harnessRegistry.list()) {
      const producesStores = typeof adapter.createStores === 'function';
      if (adapter.identity.descriptorKind === 'container') {
        expect(producesStores, `${adapter.identity.id} declares a container without stores`).toBe(
          true
        );
      }
    }
  });

  it('derives a known row kind for every registered adapter', async () => {
    const aggregator = contractAggregator();
    try {
      const descriptors = await aggregator.listDescriptors();
      const byId = new Map(descriptors.map((descriptor) => [descriptor.id, descriptor]));

      for (const adapter of harnessRegistry.list()) {
        const descriptor = byId.get(adapter.identity.id);
        expect(descriptor, `no Settings row for ${adapter.identity.id}`).toBeDefined();
        expect(KNOWN_KINDS.has(descriptor!.kind)).toBe(true);
        expect(descriptor!.kind).toBe(
          adapter.identity.descriptorKind ??
            (typeof adapter.createStores === 'function' ? 'store' : 'files')
        );
      }

      // The JSONL adapter owns no root: its row groups profiles and must not
      // claim a project count of its own.
      expect(byId.get('jsonl')?.kind).toBe('container');
      expect(byId.get('jsonl')?.projectCount).toBe(0);
      expect(
        descriptors.filter((descriptor) => descriptor.kind === 'container').map(({ id }) => id)
      ).toEqual(['jsonl']);
    } finally {
      aggregator.dispose();
    }
  });

  it('keeps every adapter and probe documented in the harness matrix', () => {
    const matrix = fs.readFileSync(path.join(process.cwd(), 'docs', 'HARNESS-MATRIX.md'), 'utf8');
    const probes = probeOtherHarnesses({ isDirectory: () => false });

    const names = [
      ...harnessRegistry.listIdentities().map((identity) => identity.name),
      ...probes.map((probe) => probe.name),
    ];
    const undocumented = names.filter((name) => !matrix.includes(name));
    expect(undocumented).toEqual([]);
    expect(probes).toHaveLength(14);
  });
});
