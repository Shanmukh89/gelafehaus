import { test, expect } from '@playwright/test';

test.describe('Website Ordering & WhatsApp Order-Ready Notifications', () => {
  test('Two-context: Website order -> Admin Website badge & UPI confirm -> Ready triggers single WhatsApp notification; QR order sends nothing', async ({
    browser,
  }) => {
    const consoleErrors: string[] = [];
    const filterAndLogError = (source: string, text: string) => {
      if (
        !text.includes('Failed to load resource') &&
        !text.includes('Supabase Edge Function') &&
        !text.includes('WebSocket connection') &&
        !text.includes('ERR_CONNECTION_REFUSED')
      ) {
        consoleErrors.push(`[${source}] ${text}`);
      }
    };

    const adminContext = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const adminPage = await adminContext.newPage();
    adminPage.on('console', msg => {
      if (msg.type() === 'error') filterAndLogError('admin', msg.text());
    });

    const customerContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const customerPage = await customerContext.newPage();
    customerPage.on('console', msg => {
      if (msg.type() === 'error') filterAndLogError('customer', msg.text());
    });
    customerPage.on('pageerror', err => consoleErrors.push(`[customer:pageerror] ${err.message}`));

    const notifyCalls: Array<{
      orderId: string;
      orderNumber: number;
      customerName: string;
      customerPhone: string;
      templateVariables: Record<string, string>;
    }> = [];

    // Intercept provider notification call on admin context to verify payload & count
    await adminPage.route('**/_dev_sync/notify', async route => {
      const postData = route.request().postDataJSON();
      notifyCalls.push(postData);
      await route.continue();
    });

    try {
      await adminPage.request.delete('/_dev_sync/orders');

      // 1. Admin logs in
      await adminPage.goto('/admin/login');
      await adminPage.getByRole('button', { name: /Sign in/i }).click();
      await adminPage.waitForURL('**/admin');
      await expect(adminPage.locator('[data-testid="realtime-status"]')).toContainText('Live');

      // 2. Customer opens / without ?table= -> public homepage, no QR prompt
      await customerPage.goto('/');
      await expect(customerPage.getByText(/Please scan your table/i)).toHaveCount(0);
      await customerPage.getByRole('button', { name: /Order online/i }).click();
      await expect(customerPage).toHaveURL(/\/menu/);
      await expect(customerPage.getByText('Online order')).toBeVisible();

      // Add item & go to checkout
      const friesCard = customerPage.locator('article:has-text("Loaded Cheese Fries")').first();
      await friesCard.scrollIntoViewIfNeeded();
      await friesCard.getByRole('button', { name: 'Add' }).click();

      await customerPage.getByRole('button', { name: /View cart/i }).click();
      await customerPage
        .locator('[role="dialog"][aria-label="Your Cart"]')
        .getByRole('button', { name: /Review & Order/i })
        .click();
      await expect(customerPage).toHaveURL(/\/checkout/);

      // Website checkout fields: Name, Phone, WhatsApp consent, Rapido notice, UPI upfront
      await expect(
        customerPage.getByText(/Once ready, book a Rapido driver to collect your order/i)
      ).toBeVisible();
      await customerPage.getByLabel(/Your Name/i).fill('Web Customer');
      await customerPage.getByLabel(/Mobile Number/i).fill('9876543210');
      await customerPage.getByLabel(/Send my order updates on WhatsApp/i).check();
      await customerPage.getByLabel(/I have completed the UPI payment/i).check();
      await customerPage.getByRole('button', { name: /Place order/i }).click();
      await expect(customerPage).toHaveURL(/\/confirmation/, { timeout: 20000 });
      await expect(customerPage.getByText(/Online order/i)).toBeVisible();

      // 3. Admin sees Website order within 2s with Website badge and phone
      const webCard = adminPage.locator('article:visible', { hasText: 'Web Customer' }).first();
      await expect(webCard).toBeVisible({ timeout: 2000 });
      await expect(webCard).toContainText('Website');
      await expect(webCard).toContainText('+919876543210');

      // Accept is disabled until UPI payment is confirmed
      const acceptBtn = webCard.getByRole('button', { name: /^Accept$/i });
      await expect(acceptBtn).toBeDisabled();

      // Confirm UPI paid -> Accept -> Mark Ready
      await webCard.getByRole('button', { name: /Confirm UPI Paid/i }).click();
      await expect(acceptBtn).toBeEnabled();
      await acceptBtn.click();

      const prepCard = adminPage.locator('article:visible', { hasText: 'Web Customer' }).first();
      await prepCard.getByRole('button', { name: /Mark Ready/i }).click();

      const readyCard = adminPage.locator('article:visible', { hasText: 'Web Customer' }).first();
      await expect(readyCard).toContainText('WhatsApp: Sent');

      // Verify exactly 1 notification call with right template variables
      expect(notifyCalls).toHaveLength(1);
      expect(notifyCalls[0].customerName).toBe('Web Customer');
      expect(notifyCalls[0].templateVariables['1']).toBe('Web Customer');
      expect(notifyCalls[0].templateVariables['2']).toBe(String(notifyCalls[0].orderNumber));
      expect(notifyCalls[0].templateVariables['3']).toContain('Gelafehaus');

      // 4. Place a QR order (/?table=07) and move to Ready -> sends NOTHING
      await customerPage.goto('/?table=07');
      await customerPage.getByRole('button', { name: /Browse Menu/i }).click();
      const colaCard = customerPage.locator('article:has-text("Craft Cola")').first();
      await colaCard.scrollIntoViewIfNeeded();
      await colaCard.getByRole('button', { name: 'Add' }).click();
      await customerPage.getByRole('button', { name: /View cart/i }).click();
      await customerPage
        .locator('[role="dialog"][aria-label="Your Cart"]')
        .getByRole('button', { name: /Review & Order/i })
        .click();
      await customerPage.getByLabel(/Your Name/i).fill('QR Diner');
      await customerPage.getByLabel(/Mobile Number/i).fill('9876543211');
      await customerPage.getByRole('button', { name: /Place order/i }).click();
      await expect(customerPage).toHaveURL(/\/confirmation/);

      const qrCard = adminPage.locator('article:visible', { hasText: 'QR Diner' }).first();
      await expect(qrCard).toBeVisible({ timeout: 2000 });
      await expect(qrCard).toContainText('Table 07');
      await qrCard.getByRole('button', { name: /^Accept$/i }).click();
      await adminPage
        .locator('article:visible', { hasText: 'QR Diner' })
        .getByRole('button', { name: /Mark Ready/i })
        .click();

      // Still only 1 notification call (none for QR order)
      expect(notifyCalls).toHaveLength(1);

      // 5. Verify source filter (All / Table / Website)
      await adminPage.getByRole('group', { name: 'Order source filter' }).getByRole('button', { name: 'Website' }).click();
      await expect(adminPage.locator('article:visible', { hasText: 'Web Customer' })).toBeVisible();
      await expect(adminPage.locator('article:visible', { hasText: 'QR Diner' })).toHaveCount(0);

      expect(consoleErrors).toEqual([]);
    } finally {
      await adminContext.close();
      await customerContext.close();
    }
  });
});
