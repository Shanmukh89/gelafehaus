import { test, expect } from '@playwright/test';

test.describe('Demo Recording Stage (/demo at 1920x1080)', () => {
  test.use({ viewport: { width: 1920, height: 1080 } });

  test('loads both devices without clipping, syncs live order, swipes with mouse, and resets demo', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', msg => {
      if (msg.type() === 'error') {
        const text = msg.text();
        if (
          !text.includes('Failed to load resource') &&
          !text.includes('Supabase Edge Function') &&
          !text.includes('WebSocket connection') &&
          !text.includes('ERR_CONNECTION_REFUSED')
        ) {
          consoleErrors.push(text);
        }
      }
    });

    await page.request.delete('/_dev_sync/orders');
    await page.goto('/demo');

    // Verify labels & both iframes exist and fit inside 1920x1080 without clipping
    await expect(page.getByText('Admin Dashboard')).toBeVisible();
    await expect(page.getByText('Customer (Table 07)')).toBeVisible();

    const adminIframeEl = page.locator('iframe[title="Admin Dashboard"]');
    const phoneIframeEl = page.locator('iframe[title="Customer (Table 07)"]');
    await expect(adminIframeEl).toBeVisible();
    await expect(phoneIframeEl).toBeVisible();

    const adminBox = await adminIframeEl.boundingBox();
    const phoneBox = await phoneIframeEl.boundingBox();
    expect(adminBox).not.toBeNull();
    expect(phoneBox).not.toBeNull();
    expect(adminBox!.x).toBeGreaterThanOrEqual(0);
    expect(adminBox!.y).toBeGreaterThanOrEqual(0);
    expect(phoneBox!.x + phoneBox!.width).toBeLessThanOrEqual(1920);
    expect(phoneBox!.y + phoneBox!.height).toBeLessThanOrEqual(1080);

    const adminFrame = page.frameLocator('iframe[title="Admin Dashboard"]');
    const phoneFrame = page.frameLocator('iframe[title="Customer (Table 07)"]');

    // 1. Log into Admin inside the iPad iframe
    await adminFrame.getByRole('button', { name: /Sign in/i }).click();
    await expect(adminFrame.locator('h1')).toContainText('Live Orders Board');
    await expect(adminFrame.locator('[data-testid="realtime-status"]')).toContainText('Live');

    // 2. Customer flow inside the iPhone iframe
    await phoneFrame.getByRole('button', { name: /Browse Menu/i }).click();
    await expect(phoneFrame.getByText('Table 07')).toBeVisible();

    // Open The Classic Smash customizer & swipe horizontally with mouse drag
    const classicCard = phoneFrame.locator('article:has-text("The Classic Smash")').first();
    await classicCard.getByRole('button', { name: 'Add' }).click();
    await expect(phoneFrame.getByRole('button', { name: /Add to cart/i })).toBeVisible();

    // Perform mouse drag-to-swipe inside the phone iframe
    const dragCenterX = phoneBox!.x + phoneBox!.width * 0.78;
    const dragCenterY = phoneBox!.y + phoneBox!.height * 0.52;
    await page.mouse.move(dragCenterX, dragCenterY);
    await page.mouse.down();
    await page.mouse.move(dragCenterX - 180, dragCenterY, { steps: 10 });
    await page.mouse.up();

    // Close customizer and quick-add Loaded Cheese Fries
    await phoneFrame.getByRole('button', { name: /Close/i }).first().click();
    const friesCard = phoneFrame.locator('article:has-text("Loaded Cheese Fries")').first();
    await friesCard.scrollIntoViewIfNeeded();
    await friesCard.getByRole('button', { name: 'Add' }).click();

    await phoneFrame.getByRole('button', { name: /View cart/i }).click();
    await phoneFrame
      .locator('[role="dialog"][aria-label="Your Cart"]')
      .getByRole('button', { name: /Review & Order/i })
      .click();

    await phoneFrame.getByLabel(/Your Name/i).fill('Demo Diner');
    await phoneFrame.getByLabel(/Mobile Number/i).fill('9876543210');
    await phoneFrame.getByRole('button', { name: /Place order/i }).click();
    await expect(phoneFrame.locator('h1')).toContainText('Order #');

    // 3. Verify Admin iPad iframe receives order within 2s, advance to Ready -> Completed -> Paid
    const orderCard = adminFrame.locator('article:visible', { hasText: 'Demo Diner' }).first();
    await expect(orderCard).toBeVisible({ timeout: 2000 });
    await orderCard.getByRole('button', { name: /^Accept$/i }).click();

    const prepCard = adminFrame.locator('article:visible', { hasText: 'Demo Diner' }).first();
    await prepCard.getByRole('button', { name: /Mark Ready/i }).click();

    const readyCard = adminFrame.locator('article:visible', { hasText: 'Demo Diner' }).first();
    await readyCard.getByRole('button', { name: /Complete Order/i }).click();

    const completedCard = adminFrame.locator('article:visible', { hasText: 'Demo Diner' }).first();
    await completedCard.getByRole('button', { name: 'Customer paid' }).click();
    await expect(completedCard).toContainText('Paid · CASH');

    // Take 1920x1080 screenshot to verify both devices fit cleanly
    await page.screenshot({ path: 'test-results/demo-1920x1080.png', fullPage: false });

    // 4. Reset demo -> rotates to Table 08 and returns phone to Welcome page
    await page.getByRole('button', { name: /Reset demo/i }).click();
    await expect(page.getByText('Customer (Table 08)')).toBeVisible();
    const phoneFrame08 = page.frameLocator('iframe[title="Customer (Table 08)"]');
    await expect(phoneFrame08.getByRole('button', { name: /Browse Menu/i })).toBeVisible();
    await expect(phoneFrame08.getByText('Table 08')).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
