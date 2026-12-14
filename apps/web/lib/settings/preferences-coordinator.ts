import {
  sanitizeShortcutsSettings,
} from "../shortcuts/shortcut-registry.ts"
import { appearanceEquals, sanitizeAppearance } from "./appearance-prefs.ts"
import type {
  AppearanceSettings,
  BehaviorSettings,
  PluginEntrySetting,
  PreferencesPatch,
  ServerSettings,
  SettingsSnapshot,
  ShortcutsSettings,
} from "./types.ts"

export interface PreferencesCoordinatorState {
  appearance: AppearanceSettings
  behavior: BehaviorSettings
  shortcuts: ShortcutsSettings
  snapshot: SettingsSnapshot | null
  restartRequiredFields: (keyof ServerSettings)[]
}

export interface ScheduleUpdateOptions {
  debounceMs?: number
  deferReactState?: boolean
}

export interface PreferencesRollbackInfo {
  error: unknown
  previousLocale?: BehaviorSettings["locale"]
  revertedLocale?: boolean
}

export interface PreferencesCoordinatorOptions {
  initialAppearance: AppearanceSettings
  initialBehavior: BehaviorSettings
  initialShortcuts?: ShortcutsSettings
  initialSnapshot: SettingsSnapshot | null
  sendPatch: (patch: PreferencesPatch) => Promise<SettingsSnapshot>
  syncAppearanceCookie?: (prefs: AppearanceSettings) => Promise<void> | void
  syncLocaleCookie?: (locale: BehaviorSettings["locale"]) => Promise<void> | void
  onLiveAppearancePreview?: (appearance: AppearanceSettings) => void
  onStateChange?: (state: PreferencesCoordinatorState) => void
  onSettled?: (snapshot: SettingsSnapshot) => void
  onError?: (rollback: PreferencesRollbackInfo) => void
}

export interface PreferencesCoordinator {
  getState(): PreferencesCoordinatorState
  scheduleUpdate(
    patch: PreferencesPatch,
    options?: ScheduleUpdateOptions
  ): Promise<SettingsSnapshot | null>
  flush(): Promise<SettingsSnapshot | null>
  applyHydratedSnapshot(snapshot: SettingsSnapshot): void
  applyAuthoritativeSnapshot(snapshot: SettingsSnapshot): void
  dispose(): void
}

function mergePluginEntries(
  base: Record<string, PluginEntrySetting> | undefined,
  incoming: Record<string, PluginEntrySetting> | undefined
): Record<string, PluginEntrySetting> | undefined {
  if (!base && !incoming) return undefined
  const out: Record<string, PluginEntrySetting> = {}
  if (base) {
    for (const [id, entry] of Object.entries(base)) {
      out[id] = { ...entry, config: { ...entry.config } }
    }
  }
  if (incoming) {
    for (const [id, entry] of Object.entries(incoming)) {
      const prev = out[id]
      out[id] = prev
        ? {
            ...prev,
            ...entry,
            config: { ...prev.config, ...entry.config },
          }
        : { ...entry, config: { ...entry.config } }
    }
  }
  return out
}

/** Deep-merges two `PreferencesPatch` objects while preserving nested `plugins.entries[id].config`. */
export function mergePreferencesPatch(
  base: PreferencesPatch | null | undefined,
  incoming: PreferencesPatch
): PreferencesPatch {
  if (!base) {
    return {
      ...(incoming.appearance ? { appearance: { ...incoming.appearance } } : {}),
      ...(incoming.behavior ? { behavior: { ...incoming.behavior } } : {}),
      ...(incoming.shortcuts
        ? {
            shortcuts: {
              ...(incoming.shortcuts.enabled !== undefined
                ? { enabled: incoming.shortcuts.enabled }
                : {}),
              ...(incoming.shortcuts.bindings !== undefined
                ? { bindings: { ...incoming.shortcuts.bindings } }
                : {}),
            },
          }
        : {}),
      ...(incoming.plugins
        ? {
            plugins: {
              ...(incoming.plugins.enabled !== undefined
                ? { enabled: incoming.plugins.enabled }
                : {}),
              ...(incoming.plugins.entries
                ? { entries: mergePluginEntries(undefined, incoming.plugins.entries) }
                : {}),
            },
          }
        : {}),
      ...(incoming.desktop ? { desktop: { ...incoming.desktop } } : {}),
    }
  }

  const next: PreferencesPatch = {}
  if (base.appearance || incoming.appearance) {
    next.appearance = { ...(base.appearance ?? {}), ...(incoming.appearance ?? {}) }
  }
  if (base.behavior || incoming.behavior) {
    next.behavior = { ...(base.behavior ?? {}), ...(incoming.behavior ?? {}) }
  }
  if (base.shortcuts || incoming.shortcuts) {
    const enabled =
      incoming.shortcuts?.enabled !== undefined
        ? incoming.shortcuts.enabled
        : base.shortcuts?.enabled
    const bindings =
      incoming.shortcuts?.bindings !== undefined
        ? { ...incoming.shortcuts.bindings }
        : base.shortcuts?.bindings !== undefined
          ? { ...base.shortcuts.bindings }
          : undefined
    next.shortcuts = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(bindings !== undefined ? { bindings } : {}),
    }
  }
  if (base.plugins || incoming.plugins) {
    const enabled =
      incoming.plugins?.enabled !== undefined
        ? incoming.plugins.enabled
        : base.plugins?.enabled
    const entries = mergePluginEntries(base.plugins?.entries, incoming.plugins?.entries)
    next.plugins = {
      ...(enabled !== undefined ? { enabled } : {}),
      ...(entries ? { entries } : {}),
    }
  }
  if (base.desktop || incoming.desktop) {
    next.desktop = { ...(base.desktop ?? {}), ...(incoming.desktop ?? {}) }
  }
  return next
}

/** Applies a `PreferencesPatch` optimistically onto `(snapshot, appearance, behavior, shortcuts)` without losing sibling fields. */
export function applyOptimisticPreferencesToSnapshot(
  baseSnapshot: SettingsSnapshot | null,
  baseAppearance: AppearanceSettings,
  baseBehavior: BehaviorSettings,
  patch: PreferencesPatch,
  baseShortcuts?: ShortcutsSettings
): {
  appearance: AppearanceSettings
  behavior: BehaviorSettings
  shortcuts: ShortcutsSettings
  snapshot: SettingsSnapshot | null
} {
  const nextAppearance = patch.appearance
    ? sanitizeAppearance({ ...baseAppearance, ...patch.appearance })
    : baseAppearance
  const nextBehavior: BehaviorSettings = patch.behavior
    ? { ...baseBehavior, ...patch.behavior }
    : baseBehavior
  const resolvedBaseShortcuts = sanitizeShortcutsSettings(
    baseShortcuts ?? baseSnapshot?.document.shortcuts
  )
  const nextShortcuts: ShortcutsSettings = patch.shortcuts
    ? sanitizeShortcutsSettings({
        enabled:
          patch.shortcuts.enabled !== undefined
            ? patch.shortcuts.enabled
            : resolvedBaseShortcuts.enabled,
        bindings:
          patch.shortcuts.bindings !== undefined
            ? { ...patch.shortcuts.bindings }
            : { ...resolvedBaseShortcuts.bindings },
      })
    : resolvedBaseShortcuts

  if (!baseSnapshot) {
    return {
      appearance: nextAppearance,
      behavior: nextBehavior,
      shortcuts: nextShortcuts,
      snapshot: null,
    }
  }

  const mergedEntries = patch.plugins?.entries
    ? mergePluginEntries(baseSnapshot.document.plugins.entries, patch.plugins.entries) ?? {}
    : baseSnapshot.document.plugins.entries

  const nextPluginsEnabled =
    patch.plugins?.enabled !== undefined
      ? patch.plugins.enabled
      : baseSnapshot.document.plugins.enabled

  const nextDiscovered = patch.plugins?.entries
    ? baseSnapshot.plugins.discovered.map((plugin) => {
        const entryPatch = patch.plugins?.entries?.[plugin.id]
        if (!entryPatch) return plugin
        return {
          ...plugin,
          enabled: entryPatch.enabled,
          config: { ...plugin.config, ...entryPatch.config },
        }
      })
    : baseSnapshot.plugins.discovered

  const nextSnapshot: SettingsSnapshot = {
    ...baseSnapshot,
    document: {
      ...baseSnapshot.document,
      appearance: nextAppearance,
      behavior: nextBehavior,
      shortcuts: nextShortcuts,
      desktop: patch.desktop
        ? { ...baseSnapshot.document.desktop, ...patch.desktop }
        : baseSnapshot.document.desktop,
      plugins: patch.plugins
        ? {
            ...baseSnapshot.document.plugins,
            enabled: nextPluginsEnabled,
            entries: mergedEntries,
          }
        : baseSnapshot.document.plugins,
    },
    plugins: patch.plugins
      ? {
          ...baseSnapshot.plugins,
          pluginsEnabled: nextPluginsEnabled,
          discovered: nextDiscovered,
        }
      : baseSnapshot.plugins,
  }

  return {
    appearance: nextAppearance,
    behavior: nextBehavior,
    shortcuts: nextShortcuts,
    snapshot: nextSnapshot,
  }
}

/**
 * Coordinates Settings preference edits with synchronous optimistic merges,
 * debounced coalescing, serialized HTTP PATCH calls, and serialized cookie sync.
 */
export function createPreferencesCoordinator(
  options: PreferencesCoordinatorOptions
): PreferencesCoordinator {
  let confirmedAppearance = sanitizeAppearance(options.initialAppearance)
  let confirmedBehavior: BehaviorSettings = { ...options.initialBehavior }
  let confirmedShortcuts: ShortcutsSettings = sanitizeShortcutsSettings(
    options.initialShortcuts ?? options.initialSnapshot?.document.shortcuts
  )
  let confirmedSnapshot: SettingsSnapshot | null = options.initialSnapshot

  let inFlightPatch: PreferencesPatch | null = null
  let inFlightPromise: Promise<SettingsSnapshot | null> | null = null
  let inFlightWaiters: ((value: SettingsSnapshot | null) => void)[] = []

  let pendingPatch: PreferencesPatch | null = null
  let pendingWaiters: ((value: SettingsSnapshot | null) => void)[] = []
  let debounceTimer: ReturnType<typeof setTimeout> | null = null

  let hydratedYet = options.initialSnapshot !== null
  let confirmedOverridesBeforeHydration: PreferencesPatch | null = null
  let hasDeferredState = false

  let cookieInFlight = false
  let queuedCookieAppearance: AppearanceSettings | null = null
  let lastSyncedCookie: AppearanceSettings | null = confirmedAppearance

  let localeInFlight = false
  let queuedLocale: BehaviorSettings["locale"] | null = null
  let lastSyncedLocale: BehaviorSettings["locale"] = confirmedBehavior.locale

  let currentState: PreferencesCoordinatorState = {
    appearance: confirmedAppearance,
    behavior: confirmedBehavior,
    shortcuts: confirmedShortcuts,
    snapshot: confirmedSnapshot,
    restartRequiredFields: confirmedSnapshot?.restartRequiredFields ?? [],
  }

  const clearDebounce = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  const enqueueCookieSync = (prefs: AppearanceSettings) => {
    if (!options.syncAppearanceCookie) return
    if (!cookieInFlight && lastSyncedCookie && appearanceEquals(lastSyncedCookie, prefs)) {
      return
    }
    queuedCookieAppearance = prefs
    if (cookieInFlight) return

    cookieInFlight = true
    const run = async () => {
      try {
        while (queuedCookieAppearance !== null) {
          const nextPrefs = queuedCookieAppearance
          queuedCookieAppearance = null
          try {
            await options.syncAppearanceCookie?.(nextPrefs)
            lastSyncedCookie = nextPrefs
          } catch {
            // Keep draining newer queued appearance updates if an earlier write fails
          }
        }
      } finally {
        cookieInFlight = false
      }
    }
    void run()
  }

  const enqueueLocaleSync = (locale: BehaviorSettings["locale"]) => {
    if (!options.syncLocaleCookie) return
    if (!localeInFlight && lastSyncedLocale === locale) {
      return
    }
    queuedLocale = locale
    if (localeInFlight) return

    localeInFlight = true
    const run = async () => {
      try {
        while (queuedLocale !== null) {
          const nextLocale = queuedLocale
          queuedLocale = null
          try {
            await options.syncLocaleCookie?.(nextLocale)
            lastSyncedLocale = nextLocale
          } catch {
            // Keep draining newer queued locale updates if an earlier write fails
          }
        }
      } finally {
        localeInFlight = false
      }
    }
    void run()
  }

  const recomputeOptimisticState = (): PreferencesCoordinatorState => {
    let working = {
      appearance: confirmedAppearance,
      behavior: confirmedBehavior,
      shortcuts: confirmedShortcuts,
      snapshot: confirmedSnapshot,
    }
    if (inFlightPatch) {
      working = applyOptimisticPreferencesToSnapshot(
        working.snapshot,
        working.appearance,
        working.behavior,
        inFlightPatch,
        working.shortcuts
      )
    }
    if (pendingPatch) {
      working = applyOptimisticPreferencesToSnapshot(
        working.snapshot,
        working.appearance,
        working.behavior,
        pendingPatch,
        working.shortcuts
      )
    }
    currentState = {
      appearance: working.appearance,
      behavior: working.behavior,
      shortcuts: working.shortcuts,
      snapshot: working.snapshot,
      restartRequiredFields: working.snapshot?.restartRequiredFields ?? [],
    }
    return currentState
  }

  const emitState = () => {
    hasDeferredState = false
    const next = recomputeOptimisticState()
    options.onStateChange?.(next)
  }

  const flushDeferredStateIfNeeded = () => {
    if (!hasDeferredState) return
    hasDeferredState = false
    options.onStateChange?.(currentState)
  }

  const resolveWaiters = (
    waiters: ((value: SettingsSnapshot | null) => void)[],
    result: SettingsSnapshot | null
  ) => {
    for (const resolve of waiters) {
      resolve(result)
    }
  }

  const drainPending = async (): Promise<SettingsSnapshot | null> => {
    clearDebounce()
    flushDeferredStateIfNeeded()
    if (inFlightPromise) {
      return inFlightPromise
    }
    if (!pendingPatch) {
      return confirmedSnapshot
    }

    let lastResult: SettingsSnapshot | null = confirmedSnapshot

    const runLoop = async (): Promise<SettingsSnapshot | null> => {
      while (pendingPatch !== null && debounceTimer === null) {
        flushDeferredStateIfNeeded()
        const batchPatch = pendingPatch
        const batchWaiters = pendingWaiters
        pendingPatch = null
        pendingWaiters = []

        const prevConfirmedLocale = confirmedBehavior.locale
        inFlightPatch = batchPatch
        inFlightWaiters = batchWaiters

        try {
          const updatedSnapshot = await options.sendPatch(batchPatch)
          inFlightPatch = null
          confirmedSnapshot = updatedSnapshot
          confirmedAppearance = sanitizeAppearance(updatedSnapshot.document.appearance)
          confirmedBehavior = { ...updatedSnapshot.document.behavior }
          confirmedShortcuts = sanitizeShortcutsSettings(updatedSnapshot.document.shortcuts)

          if (!hydratedYet) {
            confirmedOverridesBeforeHydration = mergePreferencesPatch(
              confirmedOverridesBeforeHydration,
              batchPatch
            )
          }

          emitState()
          enqueueCookieSync(confirmedAppearance)
          enqueueLocaleSync(currentState.behavior.locale)
          options.onSettled?.(updatedSnapshot)
          lastResult = updatedSnapshot
          resolveWaiters(inFlightWaiters, updatedSnapshot)
        } catch (error) {
          inFlightPatch = null
          hasDeferredState = false
          const nextState = recomputeOptimisticState()
          options.onStateChange?.(nextState)
          const localeHadChanged = batchPatch.behavior?.locale !== undefined
          const revertedLocale =
            localeHadChanged && nextState.behavior.locale === prevConfirmedLocale
          if (localeHadChanged) {
            enqueueLocaleSync(nextState.behavior.locale)
          }
          options.onError?.({
            error,
            ...(localeHadChanged ? { previousLocale: prevConfirmedLocale, revertedLocale } : {}),
          })
          lastResult = null
          resolveWaiters(inFlightWaiters, null)
        } finally {
          inFlightWaiters = []
        }
      }
      return lastResult
    }

    inFlightPromise = runLoop().finally(() => {
      inFlightPromise = null
      if (pendingPatch !== null && debounceTimer === null) {
        void drainPending()
      }
    })
    return inFlightPromise
  }

  return {
    getState() {
      return currentState
    },

    scheduleUpdate(
      patch: PreferencesPatch,
      scheduleOptions?: ScheduleUpdateOptions
    ): Promise<SettingsSnapshot | null> {
      const prevLocale = currentState.behavior.locale
      const debounceMs = scheduleOptions?.debounceMs ?? 0
      const deferReactState = Boolean(scheduleOptions?.deferReactState) && debounceMs > 0
      pendingPatch = mergePreferencesPatch(pendingPatch, patch)

      if (deferReactState) {
        hasDeferredState = true
        const next = recomputeOptimisticState()
        options.onLiveAppearancePreview?.(next.appearance)
      } else {
        emitState()
      }

      if (patch.behavior?.locale && currentState.behavior.locale !== prevLocale) {
        enqueueLocaleSync(currentState.behavior.locale)
      }

      return new Promise<SettingsSnapshot | null>((resolve) => {
        pendingWaiters.push(resolve)
        if (debounceMs > 0) {
          clearDebounce()
          debounceTimer = setTimeout(() => {
            debounceTimer = null
            void drainPending()
          }, debounceMs)
        } else {
          clearDebounce()
          void drainPending()
        }
      })
    },

    async flush(): Promise<SettingsSnapshot | null> {
      clearDebounce()
      flushDeferredStateIfNeeded()
      let hadInFlight = false
      let lastInFlightResult: SettingsSnapshot | null = confirmedSnapshot
      if (inFlightPromise) {
        hadInFlight = true
        lastInFlightResult = await inFlightPromise
      }
      if (pendingPatch) {
        return drainPending()
      }
      return hadInFlight ? lastInFlightResult : confirmedSnapshot
    },

    applyHydratedSnapshot(snapshot: SettingsSnapshot) {
      hydratedYet = true
      const baseAppearance = sanitizeAppearance(snapshot.document.appearance)
      const baseBehavior = { ...snapshot.document.behavior }
      const baseShortcuts = sanitizeShortcutsSettings(snapshot.document.shortcuts)

      if (confirmedOverridesBeforeHydration) {
        const applied = applyOptimisticPreferencesToSnapshot(
          snapshot,
          baseAppearance,
          baseBehavior,
          confirmedOverridesBeforeHydration,
          baseShortcuts
        )
        confirmedSnapshot = applied.snapshot
        confirmedAppearance = applied.appearance
        confirmedBehavior = applied.behavior
        confirmedShortcuts = applied.shortcuts
        confirmedOverridesBeforeHydration = null
      } else {
        confirmedSnapshot = snapshot
        confirmedAppearance = baseAppearance
        confirmedBehavior = baseBehavior
        confirmedShortcuts = baseShortcuts
      }

      emitState()
      enqueueCookieSync(currentState.appearance)
      enqueueLocaleSync(currentState.behavior.locale)
    },

    applyAuthoritativeSnapshot(snapshot: SettingsSnapshot) {
      hydratedYet = true
      confirmedOverridesBeforeHydration = null
      confirmedSnapshot = snapshot
      confirmedAppearance = sanitizeAppearance(snapshot.document.appearance)
      confirmedBehavior = { ...snapshot.document.behavior }
      confirmedShortcuts = sanitizeShortcutsSettings(snapshot.document.shortcuts)
      emitState()
      enqueueCookieSync(currentState.appearance)
      enqueueLocaleSync(currentState.behavior.locale)
    },

    dispose() {
      clearDebounce()
      hasDeferredState = false
      pendingPatch = null
      const waiters = pendingWaiters
      pendingWaiters = []
      resolveWaiters(waiters, null)
    },
  }
}
