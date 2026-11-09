import { test, expect } from '@playwright/test';

test.describe('Visual Regression - Dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/dashboard.html');
  });

  test('stat cards', async ({ page }) => {
    await expect(page.locator('.stats-grid')).toHaveScreenshot('stats-grid.png');
  });

  test('chart cards', async ({ page }) => {
    await expect(page.locator('.chart-card').first()).toHaveScreenshot('chart-card.png');
  });

  test('transaction list', async ({ page }) => {
    await expect(page.locator('.transaction-list')).toHaveScreenshot('transaction-list.png');
  });

  test('full dashboard', async ({ page }) => {
    await expect(page).toHaveScreenshot('full-dashboard.png', {
      fullPage: true,
      maxDiffPixels: 200,
    });
  });
});