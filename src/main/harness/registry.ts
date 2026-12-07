/**
 * HarnessRegistry - Lookup of harness adapters by id, plus registration
 * for future adapters (Codex CLI, Chat On Steroids, DeepSeek Harness) that
 * must NOT require touching Claude code.
 *
 * Shape precedent: the multi-source WorktreeSource handling in
 * src/main/types/domain.ts + WorktreeGrouper — a discriminated source
 * union keyed ahead of behavior, extended by registering new members.
 *
 * Claude remains the fallback: an unknown id resolves to the Claude adapter so
 * existing behavior never depends on registration order.
 *
 * Design notes: see [DESIGN.md](DESIGN.md).
 * Decision record: see [REGISTERED.md](REGISTERED.md).
 */

import { ChatOnSteroidsAdapter } from './ChatOnSteroidsAdapter';
import { claudeAdapter } from './ClaudeAdapter';
import { CodexAdapter } from './CodexAdapter';
import { GenericJsonlAdapter } from './GenericJsonlAdapter';

import type { HarnessAdapter, HarnessId, HarnessIdentity, SessionSource } from './types';

export class HarnessRegistry {
  private readonly adapters = new Map<HarnessId, HarnessAdapter>();

  constructor() {
    // Built-in adapters registered eagerly so the app never boots without one.
    // The deep readers lead; Chat On Steroids stays registered but last so the
    // general-purpose sources are the default first view.
    this.register(claudeAdapter);
    this.register(new CodexAdapter());
    this.register(new GenericJsonlAdapter());
    this.register(new ChatOnSteroidsAdapter());
  }

  /** Registers an adapter. Later registration of the same id replaces the earlier. */
  register(adapter: HarnessAdapter): void {
    this.adapters.set(adapter.identity.id, adapter);
  }

  /** Gets an adapter by id, falling back to Claude (zero-behavior-change fallback). */
  get(id: HarnessId = 'claude'): HarnessAdapter {
    const found = this.adapters.get(id);
    if (found) {
      return found;
    }
    return claudeAdapter;
  }

  /** Has an adapter been registered under this id? */
  has(id: HarnessId): boolean {
    return this.adapters.has(id);
  }

  /** All registered adapters, in registration order (deep readers first). */
  list(): HarnessAdapter[] {
    return [...this.adapters.values()];
  }

  /** All registered harness identities. */
  listIdentities(): HarnessIdentity[] {
    return [...this.adapters.values()].map((adapter) => adapter.identity);
  }

  /** Convenience: resolve a harness's concrete session source. */
  sessionSource(id: HarnessId = 'claude'): SessionSource {
    return this.get(id).sessionSource();
  }

  /** Removes all non-builtin registrations (tests only). */
  reset(): void {
    this.adapters.clear();
    this.register(claudeAdapter);
    this.register(new CodexAdapter());
    this.register(new GenericJsonlAdapter());
    this.register(new ChatOnSteroidsAdapter());
  }
}

/** App-wide registry singleton. */
export const harnessRegistry = new HarnessRegistry();
