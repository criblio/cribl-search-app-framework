import { expect, it, vi } from 'vitest';
import { createStore, getCurrentDataset, setCurrentDataset } from '../backend-state.js';

vi.mock('react', () => { throw new Error('Backend must load without React'); });

it('shares the dataset with existing query builders without loading React', async () => {
  const { currentDatasetStore } = await import('../current-dataset.js');
  const previous = getCurrentDataset();
  try {
    setCurrentDataset('  otel  ');
    expect(currentDatasetStore.get()).toBe('otel');
    expect(createStore(true).get()).toBe(true);
  } finally {
    setCurrentDataset(previous);
  }
});
