import { test, expect } from '@playwright/test';

test.describe('SupplySphere Manufacturing Operations E2E', () => {
  test('unauthenticated user sees login form and validates bad input', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'SupplySphere' })).toBeVisible();
    await page.getByLabel('Work Email').fill('invalid-email');
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: /Sign in/i }).click();
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('finance user logs in and navigates executive, procurement, and warehouse dashboards', async ({ page }) => {
    await page.goto('/');
    await page.getByLabel('Work Email').fill('finance@supplysphere.local');
    await page.getByLabel('Password').fill(process.env.SEED_DEMO_PASSWORD || 'Supply@2026!');
    await page.getByRole('button', { name: /Sign in/i }).click();

    await expect(page.getByRole('heading', { name: 'Executive Operations Overview' })).toBeVisible();
    await page.getByRole('button', { name: 'Procurement & POs' }).click();
    await expect(page.getByText('PO-2026-0001')).toBeVisible();

    await page.getByRole('button', { name: 'Warehouse & Ledger' }).click();
    await expect(page.getByText('LOT-STL-2026-001')).toBeVisible();
    await page.getByRole('button', { name: 'Scan & Validate' }).click();
    await expect(page.getByText('"valid": true')).toBeVisible();
  });
});
