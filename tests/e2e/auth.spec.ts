import { test, expect } from '@playwright/test'

test.describe('Authentication Flow', () => {
  test('login page has required elements', async ({ page }) => {
    await page.goto('/login.html')
    const loginForm = page.locator('#login-form')
    await expect(loginForm).toBeVisible()
    await expect(loginForm.locator('input[type="email"]')).toBeVisible()
    await expect(loginForm.locator('input[type="password"]')).toBeVisible()
    await expect(loginForm.locator('button[type="submit"]')).toBeVisible()
  })

  test('shows error on invalid login', async ({ page }) => {
    await page.route('**/auth/v2/sign-in/email', (route) =>
      route.fulfill({
        status: 401,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'Invalid email or password', code: 'INVALID_EMAIL_OR_PASSWORD' }),
      }),
    )
    await page.goto('/login.html')
    const loginForm = page.locator('#login-form')
    await loginForm.locator('input[type="email"]').fill('invalid@test.com')
    await loginForm.locator('input[type="password"]').fill('wrongpassword')
    await loginForm.locator('button[type="submit"]').click()
    await expect(page.locator('.error-message, .toast-error, [role="alert"]').first()).toBeVisible({ timeout: 10000 })
  })

  test('signup page loads', async ({ page }) => {
    await page.goto('/signup.html')
    await expect(page.locator('#signup-form')).toBeVisible()
    await expect(page.locator('#fullName')).toBeVisible()
  })
})