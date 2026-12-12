/** Shared state for query builders used in browser, CLI and backend bundles. */
export { createStore } from './create-store.js';
import { currentDatasetStore as store } from './current-dataset.js';

/**
 * Current active dataset name. Empty string until set — and it is still
 * empty at import time: `<DatasetProvider>` applies `defaultDataset`
 * during its first render. Read it when a query is built (in a function or
 * effect), never in a module-scope constant, or `kqlDatasetId('')` throws.
 * An app that needs a value at import time calls `setCurrentDataset()` at
 * module scope in an entry module imported before any KQL-building module.
 */
export function getCurrentDataset(): string {
  return store.get();
}

/**
 * Set the current dataset and notify all subscribers. No-op if the
 * value is unchanged. Typically called from DatasetProvider after it
 * loads the saved value from the KV store, or after the user picks
 * a new value on the Settings page.
 */
export function setCurrentDataset(name: string): void {
  store.set((name || '').trim());
}

/** Subscribe to dataset changes. Returns an unsubscribe function. */
export function subscribeDataset(fn: () => void): () => void {
  return store.subscribe(fn);
}
