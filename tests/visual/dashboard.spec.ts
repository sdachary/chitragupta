import { test, expect } from '@playwright/test';

test.describe('Visual Regression - Dashboard', () => {
  test.beforeEach(async ({ page }) => {
    // Mock authentication if needed
    await page.goto('/dashboard');
  });

  test('stat cards', async ({ page }) => {
    await expect(page.locator('.stats-grid')).toHaveScreenshot('stats-grid.png');
  });

  test('chart card', async ({ page }) => {
    await expect(page.locator('.chart-card').first()).toHaveScreenshot('chart-card.png');
  });

  test('attention card', async ({ page }) => {
    await expect(page.locator('.card').filter({ hasText: 'Attention' })).toHaveScreenshot('attention-card.png');
  });

  test('full dashboard', async ({ page }) => {
    await expect(page).toHaveScreenshot('full-dashboard.png', {
      fullPage: true,
      maxDiffPixels: 200,
    });
  });
});