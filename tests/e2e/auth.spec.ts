import { test, expect } from '@playwright/test'

test.describe('Authentication Flow', () => {
  test('login page has required elements', async ({ page }) => {
    await page.goto('/login.html')
    await expect(page.locator('form')).toBeVisible()
    await expect(page.locator('input[type="email"]')).toBeVisible()
    await expect(page.locator('input[type="password"]')).toBeVisible()
    await expect(page.locator('button[type="submit"]')).toBeVisible()
  })

  test('shows error on invalid login', async ({ page }) => {
    await page.goto('/login.html')
    await page.fill('input[type="email"]', 'invalid@test.com')
    await page.fill('input[type="password"]', 'wrongpassword')
    await page.click('button[type="submit"]')
    await expect(page.locator('.error-message, .toast-error, [role="alert"]').first()).toBeVisible({ timeout: 10000 })
  })

  test('signup page loads', async ({ page }) => {
    await page.goto('/signup.html')
    await expect(page.locator('form')).toBeVisible()
    await expect(page.locator('input[name="fullName"]')).toBeVisible()
  })
})
