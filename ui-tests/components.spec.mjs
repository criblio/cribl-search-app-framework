import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.route('**/api/v1/ai/event', route => route.fulfill({ status: 204 }));
});

test.afterEach(async ({ page }) => {
  expect(await page.pageErrors()).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
});

test('the prompt accepts multiline input, sends once and resets', async ({ page }) => {
  const messages = [];
  await page.route('**/api/v1/ai/q/agents/local_search', route => {
    messages.push(route.request().postDataJSON().messages[0].content);
    return route.fulfill({ body: JSON.stringify({ role: 'assistant', content: 'Results ready' }) + '\n' });
  });
  await page.goto('/');
  const input = page.getByLabel('Investigation prompt');
  await expect(page.getByText('Start an investigation')).toBeVisible();
  const title = await page.getByText('Copilot Investigation', { exact: true }).boundingBox();
  expect(title.x).toBeGreaterThan(0);
  expect(title.y).toBeGreaterThan(0);
  await input.click();
  await page.keyboard.type('Check latency');
  await page.keyboard.press('Shift+Enter');
  await page.keyboard.type('by region');
  expect(messages).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(page.getByText('Results ready')).toBeVisible();
  expect(messages).toEqual(['Check latency\nby region']);
  await expect(page.getByRole('button', { name: 'Export PNG' })).toBeVisible();
  await page.getByRole('button', { name: 'New investigation' }).click();
  await expect(page.getByText('Start an investigation')).toBeVisible();
  await expect(input).toHaveText('');
});

test('a suggestion starts a run and the processing control stops it', async ({ page }) => {
  await page.route('**/api/v1/ai/q/agents/local_search', () => {});
  await page.goto('/');
  await page.getByRole('button', { name: 'Find errors' }).click();
  await expect(page.getByText('Find errors')).toBeVisible();
  await expect(page.getByRole('status')).toBeVisible();
  await page.getByRole('button', { name: 'Stop' }).click();
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible();
  await expect(page.getByRole('status')).toHaveCount(0);
});

test('both result previews keep duplicate IDs, zero, nested values and limits', async ({ page }) => {
  await page.goto('/#tables');
  const grids = page.getByRole('grid', { name: 'Query results' });
  await expect(grids).toHaveCount(2);
  for (const [index, count] of [2, 20].entries()) {
    const grid = grids.nth(index);
    await expect(grid.getByText('duplicate')).toHaveCount(count);
    await expect(grid.getByText('0', { exact: true })).toBeVisible();
    await expect(grid.getByText('{"zone":"west"}')).toBeVisible();
  }
  await expect(page.getByText('… 1 more row', { exact: true })).toBeVisible();
  await expect(page.getByText('… 1 more row (all fed to the agent)')).toBeVisible();
});

test('search cards show executed bounds and distinguish failure from empty results', async ({ page }) => {
  await page.goto('/#search');
  await expect(page.getByText('dataset="demo"', { exact: true })).toHaveCount(2);
  await expect(page.getByText('-1h to now · 0 rows · 5ms', { exact: true })).toBeVisible();
  await expect(page.getByText('Search failed · 5ms', { exact: true })).toBeVisible();
  await expect(page.getByText('Denied', { exact: true })).toBeVisible();
});

test('code cards expand and collapse without truncating the source', async ({ page }) => {
  await page.goto('/#code');
  await expect(page.getByText('line 15')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show 1 more line' }).click();
  await expect(page.getByText('line 15')).toBeVisible();
  await page.getByRole('button', { name: 'Show less' }).click();
  await expect(page.getByText('line 15')).toHaveCount(0);
});

test('setup saves a public URL and a separate encrypted credential', async ({ page }) => {
  const writes = [];
  await page.route('**/api/v1/kvstore/**', route => {
    const request = route.request();
    if (request.method() === 'GET') return route.fulfill({ status: 404, json: { message: 'Key not found' } });
    writes.push([request.url().split('/kvstore/')[1], request.postData()]);
    return route.fulfill({ status: 204 });
  });
  await page.goto('/#setup');
  await page.getByLabel('GoatTown service URL').fill('https://example.test');
  await page.getByRole('button', { name: 'Save URL' }).click();
  await expect(page.getByText(/service rejected/)).toBeVisible();
  const token = page.getByLabel('App token', { exact: true });
  await expect(token).toHaveAttribute('type', 'password');
  const save = page.getByRole('button', { name: 'Save token' });
  await expect(save).toBeDisabled();
  await token.fill('dummy-token');
  await save.click();
  await expect(token).toHaveValue('');
  expect(writes).toEqual([
    ['goattown-setup', JSON.stringify({ serviceUrl: 'https://example.test', stagedRevisionId: null })],
    ['goattown_token?encrypted=true', 'dummy-token'],
  ]);
});

test('the send button stays in view when replies overflow', async ({ page }) => {
  const answer = Array.from({ length: 80 }, (_, i) => 'Evidence ' + i).join('\n\n');
  await page.route('**/api/v1/ai/q/agents/local_search', route => route.fulfill({
    body: JSON.stringify({ role: 'assistant', content: answer }) + '\n',
  }));
  await page.goto('/');
  const input = page.getByLabel('Investigation prompt');
  await input.fill('Analyze elevated latency');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Evidence 79', { exact: true })).toBeInViewport();
  await expect(page.getByText('Evidence 0', { exact: true })).not.toBeInViewport();
  await expect(input).toBeInViewport();
  await expect(page.getByRole('button', { name: 'New investigation' })).toBeInViewport();
});
