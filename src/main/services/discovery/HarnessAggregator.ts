/**
 * HarnessAggregator - merges every registered store-backed harness into the
 * app's existing Project/Session/ParsedMessage domain model.
 *
 * The scanner stays responsible for Claude's JSONL tree. This service adds the
 * harnesses whose sessions are not files: Chat On Steroids (SQLite), Codex
 * (date-sharded rollouts) and user-configured JSONL export folders.
 *
 * Routing rule: a project id belongs to at most one store. The aggregator keeps
 * that binding, so callers (ProjectScanner, SessionParser, IPC) never need to
 * know which harness a project came from.
 */

import { claudeAdapter, harnessRegistry, probeOtherHarnesses } from '@main/harness';
import { extractTextContent } from '@main/utils/jsonl';
import { createLogger } from '@shared/utils/logger';
import * as fs from 'fs';

import type {
  HarnessesConfig,
  HarnessProbeResult,
  HarnessSessionStore,
  HarnessStoreSession,
} from '@main/harness';
import type { ParsedMessage, Project, SearchResult, SearchSessionsResult, Session } from '@main/types';
import type { HarnessDescriptor } from '@shared/types';

const logger = createLogger('Discovery:HarnessAggregator');

/** Bindings are reused briefly; a scan refreshes them eagerly. */
const INDEX_TTL_MS = 30_000;
const SEARCH_SESSION_LIMIT = 40;

interface Binding {
  store: HarnessSessionStore;
  /** The id the store itself uses (equals the domain project id today) */
  storeProjectId: string;
  project: Project;
}

export interface HarnessAggregatorOptions {
  getConfig: () => HarnessesConfig;
  /** Injectable for Settings tests; defaults to the real read-only probes. */
  detectHarnesses?: () => HarnessProbeResult[];
}

export class HarnessAggregator {
  private readonly getConfig: () => HarnessesConfig;
  private readonly detectHarnesses: () => HarnessProbeResult[];
  private stores = new Map<string, HarnessSessionStore>();
  private bindings = new Map<string, Binding>();
  private indexAt = 0;
  private indexPromise: Promise<void> | null = null;
  /**
   * Project ids proven not to belong to a harness. Claude project ids are
   * looked up on every session open; without this cache each miss would probe
   * every store (Codex would walk its whole rollout tree).
   */
  private misses = new Set<string>();
  /** Config snapshot the current stores were built from. */
  private storesConfigKey = '';

  constructor(options: HarnessAggregatorOptions) {
    this.getConfig = options.getConfig;
    this.detectHarnesses = options.detectHarnesses ?? probeOtherHarnesses;
  }

  // ===========================================================================
  // Store lifecycle
  // ===========================================================================

  /**
   * Builds the store set for the current config, reusing instances whose
   * harness id and root are unchanged so their caches and DB handles survive.
   */
  private ensureStores(): HarnessSessionStore[] {
    const config = this.getConfig();
    const configKey = JSON.stringify([
      config.enabled ?? {},
      config.roots ?? {},
      Array.isArray(config.profiles) ? config.profiles : [],
    ]);
    if (configKey === this.storesConfigKey) {
      return [...this.stores.values()];
    }
    const desired = new Map<string, HarnessSessionStore>();

    for (const adapter of harnessRegistry.list()) {
      if (!adapter.createStores) {
        continue;
      }
      // The generic JSONL adapter is a container: its profiles own enablement.
      // Ignore a legacy base-level disable so profiles cannot be stranded.
      if (
        config.enabled?.[adapter.identity.id] === false &&
        adapter.identity.id !== 'jsonl'
      ) {
        continue;
      }

      const created = adapter.createStores({
        rootPath: config.roots?.[adapter.identity.id] ?? null,
        profiles: Array.isArray(config.profiles) ? config.profiles : [],
      });

      for (const store of created) {
        // The synthetic root-override profile is not an independent source and
        // has no enable control; an old persisted `false` must not hide it.
        if (config.enabled?.[store.harnessId] === false && store.harnessId !== 'jsonl:__root') {
          store.dispose();
          continue;
        }
        const key = `${store.harnessId}::${store.root}`;
        const existing = this.stores.get(key);
        if (existing) {
          // Same source: keep the warmed instance, drop the duplicate.
          store.dispose();
          desired.set(key, existing);
        } else {
          desired.set(key, store);
        }
      }
    }

    for (const [key, store] of this.stores) {
      if (!desired.has(key)) {
        store.dispose();
      }
    }

    this.stores = desired;
    this.storesConfigKey = configKey;
    return [...desired.values()];
  }

  /** Drops every store and binding; the next call rebuilds from config. */
  invalidate(): void {
    for (const store of this.stores.values()) {
      store.dispose();
    }
    this.stores.clear();
    this.bindings.clear();
    this.misses.clear();
    this.indexAt = 0;
    this.storesConfigKey = '';
  }

  dispose(): void {
    this.invalidate();
  }

  // ===========================================================================
  // Project / session discovery
  // ===========================================================================

  private toProject(
    store: HarnessSessionStore,
    project: { id: string; path: string; name: string; createdAt: number; mostRecentSession?: number },
    sessions: HarnessStoreSession[]
  ): Project {
    const mostRecent =
      project.mostRecentSession ?? Math.max(...sessions.map((session) => session.updatedAt ?? session.createdAt), 0);
    return {
      id: project.id,
      path: project.path,
      name: project.name,
      sessions: sessions.map((session) => session.id),
      createdAt: project.createdAt,
      ...(mostRecent > 0 ? { mostRecentSession: mostRecent } : {}),
      harness: store.harnessId,
    };
  }

  private toSession(
    binding: Binding,
    session: HarnessStoreSession
  ): Session {
    return {
      id: session.id,
      projectId: binding.project.id,
      projectPath: binding.project.path,
      createdAt: session.createdAt,
      ...(session.updatedAt ? { updatedAt: session.updatedAt } : {}),
      ...(session.firstMessage ? { firstMessage: session.firstMessage } : {}),
      hasSubagents: session.hasSubagents === true,
      messageCount: session.messageCount,
      ...(session.isOngoing ? { isOngoing: true } : {}),
      ...(session.gitBranch ? { gitBranch: session.gitBranch } : {}),
      metadataLevel: 'deep',
      harness: binding.store.harnessId,
    };
  }

  /**
   * Lists projects from every available store and rebuilds the bindings.
   * Store failures are logged and skipped; they never fail the whole scan.
   */
  async scanProjects(): Promise<Project[]> {
    const stores = this.ensureStores();
    const config = this.getConfig();
    const bindings = new Map<string, Binding>();
    const projects: Project[] = [];

    for (const store of stores) {
      // Keep the synthetic root-override profile in sync with ensureStores(),
      // which ignores a legacy disabled flag for this non-toggleable source.
      if (
        config.enabled?.[store.harnessId] === false &&
        store.harnessId !== 'jsonl:__root'
      ) {
        continue;
      }
      try {
        if (!(await store.isAvailable())) {
          continue;
        }
        for (const project of await store.listProjects()) {
          if (bindings.has(project.id)) {
            logger.warn(
              `Harness project id collision for "${project.id}" (${store.harnessId}); keeping the first binding`
            );
            continue;
          }
          const sessions = await store.listSessions(project.id);
          if (sessions.length === 0) {
            continue;
          }
          const domain = this.toProject(store, project, sessions);
          bindings.set(project.id, { store, storeProjectId: project.id, project: domain });
          projects.push(domain);
        }
      } catch (error) {
        logger.error(
          `Harness store ${store.harnessId} failed during scan: ${error instanceof Error ? error.message : String(error)}`
        );
      }
    }

    this.bindings = bindings;
    this.misses.clear();
    this.indexAt = Date.now();
    return projects.sort((a, b) => (b.mostRecentSession ?? 0) - (a.mostRecentSession ?? 0));
  }

  private async ensureIndex(): Promise<void> {
    if (Date.now() - this.indexAt < INDEX_TTL_MS) {
      return;
    }
    this.indexPromise ??= this.scanProjects()
      .then(() => undefined)
      .catch((error: unknown) => {
        logger.error(
          `Harness index refresh failed: ${error instanceof Error ? error.message : String(error)}`
        );
      })
      .finally(() => {
        this.indexPromise = null;
      });
    await this.indexPromise;
  }

  private async getBinding(projectId: string): Promise<Binding | null> {
    const existing = this.bindings.get(projectId);
    if (existing) {
      return existing;
    }
    if (this.misses.has(projectId)) {
      return null;
    }

    await this.ensureIndex();
    const afterRefresh = this.bindings.get(projectId);
    if (afterRefresh) {
      return afterRefresh;
    }

    // A fresh index is authoritative: do not probe every store for a project
    // the scan already proved is Claude's.
    if (this.indexAt > 0 && Date.now() - this.indexAt < INDEX_TTL_MS) {
      this.misses.add(projectId);
      return null;
    }

    // Last resort: probe stores directly (e.g. a deep link opened before any
    // scan completed).
    for (const store of this.ensureStores()) {
      try {
        if (await store.hasProject(projectId)) {
          const projects = await store.listProjects();
          const project = projects.find((entry) => entry.id === projectId);
          if (!project) {
            continue;
          }
          const sessions = await store.listSessions(projectId);
          const domain = this.toProject(store, project, sessions);
          const binding: Binding = { store, storeProjectId: projectId, project: domain };
          this.bindings.set(projectId, binding);
          return binding;
        }
      } catch {
        // Probing is best-effort.
      }
    }

    this.misses.add(projectId);
    return null;
  }

  /** The store that owns a project id, or null when it is a Claude project. */
  async resolveHarness(projectId: string): Promise<HarnessSessionStore | null> {
    return (await this.getBinding(projectId))?.store ?? null;
  }

  async isHarnessProject(projectId: string): Promise<boolean> {
    return (await this.getBinding(projectId)) !== null;
  }

  /** The domain project for a store-backed id, or null for a Claude id. */
  async getProject(projectId: string): Promise<Project | null> {
    const binding = await this.getBinding(projectId);
    return binding?.project ?? null;
  }

  /** Finds a session by exact id across every store-backed project. */
  async findSessionById(
    sessionId: string
  ): Promise<{ projectId: string; session: Session } | null> {
    await this.ensureIndex();
    for (const binding of this.bindings.values()) {
      try {
        const sessions = await binding.store.listSessions(binding.storeProjectId);
        const match = sessions.find((session) => session.id === sessionId);
        if (match) {
          return { projectId: binding.project.id, session: this.toSession(binding, match) };
        }
      } catch {
        // A broken store must not break lookup for the others.
      }
    }
    return null;
  }

  /** Finds sessions whose id contains `fragment` (case-insensitive). */
  async findSessionsByPartialId(
    fragment: string,
    maxResults: number
  ): Promise<{ projectId: string; session: Session }[]> {
    const needle = fragment.toLowerCase();
    if (!needle) {
      return [];
    }

    await this.ensureIndex();
    const results: { projectId: string; session: Session }[] = [];
    for (const binding of this.bindings.values()) {
      try {
        const sessions = await binding.store.listSessions(binding.storeProjectId);
        for (const session of sessions) {
          if (!session.id.toLowerCase().includes(needle)) {
            continue;
          }
          results.push({
            projectId: binding.project.id,
            session: this.toSession(binding, session),
          });
          if (results.length >= maxResults) {
            return results;
          }
        }
      } catch {
        // Skip a broken store.
      }
    }
    return results;
  }

  async listSessions(projectId: string): Promise<Session[]> {
    const binding = await this.getBinding(projectId);
    if (!binding) {
      return [];
    }
    const sessions = await binding.store.listSessions(binding.storeProjectId);
    return sessions.map((session) => this.toSession(binding, session));
  }

  async getSession(projectId: string, sessionId: string): Promise<Session | null> {
    const sessions = await this.listSessions(projectId);
    return sessions.find((session) => session.id === sessionId) ?? null;
  }

  async readMessages(projectId: string, sessionId: string): Promise<ParsedMessage[]> {
    const binding = await this.getBinding(projectId);
    if (!binding) {
      return [];
    }
    return binding.store.readMessages(binding.storeProjectId, sessionId);
  }

  async fingerprint(projectId: string, sessionId: string): Promise<string | undefined> {
    const binding = await this.getBinding(projectId);
    if (!binding) {
      return undefined;
    }
    return binding.store.fingerprint(binding.storeProjectId, sessionId);
  }

  // ===========================================================================
  // Search
  // ===========================================================================

  /** In-memory search across a store-backed project's sessions. */
  async searchProject(
    projectId: string,
    query: string,
    maxResults: number
  ): Promise<SearchSessionsResult> {
    const binding = await this.getBinding(projectId);
    if (!binding || !query.trim()) {
      return { results: [], totalMatches: 0, sessionsSearched: 0, query };
    }

    const needle = query.toLowerCase();
    const sessions = (await binding.store.listSessions(binding.storeProjectId)).slice(
      0,
      SEARCH_SESSION_LIMIT
    );
    const results: SearchResult[] = [];
    let sessionsSearched = 0;

    for (const session of sessions) {
      sessionsSearched += 1;
      const messages = await binding.store.readMessages(binding.storeProjectId, session.id);
      for (const message of messages) {
        if (results.length >= maxResults) {
          break;
        }
        const text = extractTextContent(message);
        const index = text.toLowerCase().indexOf(needle);
        if (index === -1) {
          continue;
        }
        const start = Math.max(0, index - 60);
        results.push({
          sessionId: session.id,
          projectId,
          sessionTitle: session.firstMessage ?? session.title,
          matchedText: text.slice(index, index + Math.min(200, text.length - index)),
          context: text.slice(start, index + 160),
          messageType: message.type === 'assistant' ? 'assistant' : 'user',
          timestamp: message.timestamp.getTime(),
          messageUuid: message.uuid,
        });
      }
      if (results.length >= maxResults) {
        break;
      }
    }

    return {
      results,
      totalMatches: results.length,
      sessionsSearched,
      query,
    };
  }

  // ===========================================================================
  // Watching
  // ===========================================================================

  /** Per-project change tokens used by FileWatcher's poll loop. */
  async listChangeTokens(): Promise<{ projectId: string; harnessId: string; token: number }[]> {
    const tokens: { projectId: string; harnessId: string; token: number }[] = [];
    for (const store of this.ensureStores()) {
      try {
        for (const token of await store.listChangeTokens()) {
          tokens.push({ ...token, harnessId: store.harnessId });
        }
      } catch {
        // A store that cannot report tokens simply does not participate.
      }
    }
    return tokens;
  }

  // ===========================================================================
  // Descriptors (Settings)
  // ===========================================================================

  /** Adapter plus profile descriptors with live availability. */
  async listDescriptors(): Promise<HarnessDescriptor[]> {
    const config = this.getConfig();
    const descriptors: HarnessDescriptor[] = [];
    const stores = this.ensureStores();
    const availableByHarness = new Map<string, boolean>();
    const storeRootByHarness = new Map<string, string>();

    for (const store of stores) {
      let available = false;
      try {
        available = await store.isAvailable();
      } catch {
        available = false;
      }
      // JSONL stores are named `jsonl:<profile>`. A profile's availability must
      // not make the base adapter row claim that its displayed root was read;
      // only the synthetic root-override store represents the base row.
      if (!store.harnessId.includes(':')) {
        availableByHarness.set(store.harnessId, available);
      } else if (store.harnessId === 'jsonl:__root') {
        availableByHarness.set('jsonl', available);
      }
      availableByHarness.set(
        store.harnessId,
        (availableByHarness.get(store.harnessId) ?? false) || available
      );
      if (!storeRootByHarness.has(store.harnessId)) {
        storeRootByHarness.set(store.harnessId, store.root);
      }
    }

    const projectCount = (harnessId: string): number => {
      let count = 0;
      for (const binding of this.bindings.values()) {
        if (binding.store.harnessId === harnessId) {
          count += 1;
        }
      }
      return count;
    };

    for (const adapter of harnessRegistry.list()) {
      const id = adapter.identity.id;
      const isStore = typeof adapter.createStores === 'function';
      // A container adapter has stores but no root of its own: its row groups
      // the per-profile rows instead of reading anything itself.
      const descriptorKind = adapter.identity.descriptorKind ?? (isStore ? 'store' : 'files');
      // The store applies CODEX_HOME / CHAT_ON_STEROIDS_HOME; report the directory it
      // actually reads, not only the adapter's conventional default.
      const storeRoot = id === 'jsonl' ? undefined : storeRootByHarness.get(id);
      const root = config.roots?.[id] ?? storeRoot ?? adapter.discoverRoot();

      let available: boolean;
      if (id === 'claude') {
        // Claude's root is owned by General settings / CLAUDE_ROOT, not by the
        // harness section, so report its actual presence without offering a
        // harness-level override.
        try {
          available = fs.existsSync(claudeAdapter.sessionSource().projectsDir);
        } catch {
          available = false;
        }
      } else if (isStore) {
        // Any readable store for this adapter makes the adapter available; an
        // adapter whose every configured root is missing stays unavailable.
        available = availableByHarness.get(id) ?? false;
      } else {
        available = true;
      }

      descriptors.push({
        id,
        name: adapter.identity.name,
        kind: descriptorKind,
        root,
        enabled: id === 'jsonl' || config.enabled?.[id] !== false,
        available,
        projectCount: projectCount(id),
        ...(adapter.identity.detectInfo ? { detail: adapter.identity.detectInfo } : {}),
      });
    }

    const describedProfileIds = new Set<string>();
    for (const store of stores) {
      if (!store.harnessId.includes(':')) {
        continue;
      }
      describedProfileIds.add(store.harnessId);
      const isSyntheticRoot = store.harnessId === 'jsonl:__root';
      descriptors.push({
        id: store.harnessId,
        name: store.displayName,
        kind: 'store',
        root: store.root,
        enabled: isSyntheticRoot || config.enabled?.[store.harnessId] !== false,
        available: availableByHarness.get(store.harnessId) ?? false,
        projectCount: projectCount(store.harnessId),
        detail: isSyntheticRoot
          ? 'JSON/JSONL export root override'
          : 'JSON/JSONL export profile',
      });
    }

    // Disabled profile stores are not constructed, but the profile still needs
    // a row: otherwise its enable checkbox disappears and cannot be turned back
    // on. Availability is unknown until it is read, so report it as not loaded.
    for (const profile of config.profiles) {
      const id = `jsonl:${profile.id}`;
      if (describedProfileIds.has(id)) {
        continue;
      }
      const enabled = config.enabled?.[id] !== false;
      descriptors.push({
        id,
        name: profile.name,
        kind: 'store',
        root: profile.rootPath,
        enabled,
        available: false,
        projectCount: 0,
        detail: enabled
          ? 'JSON/JSONL export profile — not loaded'
          : 'JSON/JSONL export profile — disabled',
      });
    }

    for (const probe of this.detectHarnesses()) {
      // A real adapter owns the id once one exists; never shadow it with a
      // detection-only row.
      if (harnessRegistry.has(probe.id)) {
        continue;
      }
      descriptors.push({
        id: probe.id,
        name: probe.name,
        kind: 'detected',
        root: probe.root,
        enabled: true,
        available: probe.detected,
        projectCount: 0,
        detail: probe.detail,
      });
    }

    return descriptors;
  }
}
