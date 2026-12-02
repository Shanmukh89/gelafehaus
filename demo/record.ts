import fs from 'node:fs';
import path from 'node:path';
import { chromium, type Frame, type Locator, type Page } from '@playwright/test';
import { generateAllNarrationClips, type GeneratedClip } from './tts';
import { buildVoiceoverAndVideos, type TimelineEntry } from './postprocess';

function loadEnvFile(filePath: string) {
  if (!fs.existsSync(filePath)) return;
  for (const line of fs.readFileSync(filePath, 'utf-8').split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvFile(path.resolve(process.cwd(), '.env.demo'));
loadEnvFile(path.resolve(process.cwd(), '.env.local'));
loadEnvFile(path.resolve(process.cwd(), '.env'));

const BASE_URL = process.env.DEMO_BASE_URL || 'http://localhost:5173';
const ADMIN_EMAIL = process.env.DEMO_ADMIN_EMAIL || '';
const ADMIN_PASSWORD = process.env.DEMO_ADMIN_PASSWORD || '';
const CUSTOMER_NAME = process.env.DEMO_CUSTOMER_NAME || 'Shanmukh';
const CUSTOMER_PHONE = process.env.DEMO_CUSTOMER_PHONE || '7277299599';

const OUT_DIR = path.resolve(process.cwd(), 'demo/out');

async function humanMoveAndClick(page: Page, locator: Locator) {
  await locator.waitFor({ state: 'visible', timeout: 10000 });
  await locator.scrollIntoViewIfNeeded();
  await page.waitForTimeout(120);
  const box = await locator.boundingBox();
  if (box) {
    const targetX = box.x + box.width / 2;
    const targetY = box.y + box.height / 2;
    await page.mouse.move(targetX, targetY, { steps: 14 });
    await page.waitForTimeout(120);
  }
  await locator.click();
  await page.waitForTimeout(350);
}

async function humanType(page: Page, locator: Locator, text: string) {
  await locator.waitFor({ state: 'visible', timeout: 10000 });
  await humanMoveAndClick(page, locator);
  await locator.fill('');
  await locator.pressSequentially(text, { delay: 55 });
  await page.waitForTimeout(200);
}

async function retryOnce(
  page: Page,
  stepName: string,
  fn: () => Promise<void>
) {
  try {
    await fn();
  } catch (err) {
    console.warn(`[demo] Step "${stepName}" failed once, retrying...`, err);
    try {
      await page.waitForTimeout(500);
      await fn();
    } catch (retryErr) {
      fs.mkdirSync(OUT_DIR, { recursive: true });
      const shotPath = path.join(OUT_DIR, `abort-${stepName.replace(/[^a-z0-9_-]/gi, '_')}.png`);
      await page.screenshot({ path: shotPath, fullPage: false }).catch(() => {});
      console.error(`[demo] Step "${stepName}" failed after retry. Screenshot saved to ${shotPath}`);
      throw retryErr;
    }
  }
}

async function runDemoRecording() {
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) {
    throw new Error('DEMO_ADMIN_EMAIL and DEMO_ADMIN_PASSWORD must be set in .env.demo');
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });

  // 1. Pre-generate all TTS clips & read exact durations
  const clips = await generateAllNarrationClips();
  const clipMap = new Map<string, GeneratedClip>(clips.map(c => [c.id, c]));

  const browser = await chromium.launch({ headless: false });
  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    recordVideo: {
      dir: OUT_DIR,
      size: { width: 1920, height: 1080 },
    },
  });

  const t0 = Date.now();
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  const failedRequests: string[] = [];
  page.on('console', msg => {
    if (msg.type() === 'error') {
      const txt = msg.text();
      if (
        !txt.includes('ERR_NETWORK_IO_SUSPENDED') &&
        !txt.includes('Failed to load resource')
      ) {
        consoleErrors.push(txt);
      }
    }
  });
  page.on('requestfailed', req => {
    const errText = req.failure()?.errorText || 'failed';
    const url = req.url();
    if (
      errText === 'net::ERR_ABORTED' ||
      url.startsWith('blob:') ||
      url.includes('images.unsplash.com')
    ) {
      return;
    }
    failedRequests.push(`${req.method()} ${url} (${errText})`);
  });

  const timeline: TimelineEntry[] = [];

  async function runNarratedStep(id: string, actionFn: () => Promise<void>) {
    const clip = clipMap.get(id);
    if (!clip) throw new Error(`Missing TTS clip for ${id}`);
    const tStart = (Date.now() - t0) / 1000;
    await retryOnce(page, id, actionFn);
    const elapsedSinceStart = (Date.now() - t0) / 1000 - tStart;
    const minDuration = clip.duration + 0.4;
    if (elapsedSinceStart < minDuration) {
      await page.waitForTimeout(Math.round((minDuration - elapsedSinceStart) * 1000));
    }
    const tEnd = (Date.now() - t0) / 1000;
    timeline.push({
      id: clip.id,
      text: clip.text,
      markedText: clip.markedText,
      t_start: Number(tStart.toFixed(3)),
      t_end: Number(tEnd.toFixed(3)),
      audio: clip.audioPath,
      duration: clip.duration,
      words: clip.words,
    });
  }

  try {
    await page.goto(`${BASE_URL}/demo`, { waitUntil: 'networkidle' });
    // Focus outer page and enable Clean Mode (press H) so labels & controls are hidden
    await page.mouse.click(30, 30);
    await page.keyboard.press('h');
    await page.getByText('Admin Dashboard').waitFor({ state: 'hidden', timeout: 5000 });
    await page.waitForTimeout(300);

    const adminFrame = page.frameLocator('iframe[title="Admin Dashboard"]');
    const phoneFrame = page.frameLocator('iframe[title^="Customer (Table"]');

    // ─── A. Intro & Admin Login ───
    await runNarratedStep('N01', async () => {
      await page.waitForTimeout(2000);
    });

    await runNarratedStep('N02', async () => {
      await humanType(page, adminFrame.getByLabel(/Email address/i), ADMIN_EMAIL);
      await humanType(page, adminFrame.getByLabel(/Password/i), ADMIN_PASSWORD);
      await humanMoveAndClick(page, adminFrame.getByRole('button', { name: /Sign in/i }));
      await adminFrame.locator('h1', { hasText: 'Live Orders Board' }).waitFor({ timeout: 10000 });
    });

    // ─── B. QR Order (CASH) ───
    await runNarratedStep('N03', async () => {
      await phoneFrame.getByRole('button', { name: /Browse Menu/i }).waitFor();
      await page.waitForTimeout(600);
      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /Browse Menu/i }));
    });

    await runNarratedStep('N04', async () => {
      await phoneFrame.locator('article').first().waitFor();
      await page.waitForTimeout(900);
    });

    await runNarratedStep('N05', async () => {
      const classicCard = phoneFrame.locator('article:has-text("The Classic Smash")').first();
      await humanMoveAndClick(page, classicCard.getByRole('button', { name: 'Add' }));
      await phoneFrame.getByRole('button', { name: /Add to cart/i }).waitFor();

      const phoneElBox = await page.locator('iframe[title^="Customer"]').boundingBox();
      if (!phoneElBox) throw new Error('Phone iframe box missing');
      const cx = phoneElBox.x + phoneElBox.width * 0.75;
      const cy = phoneElBox.y + phoneElBox.height * 0.45;

      // Swipe through 3 items via drag, then back
      for (const dir of [-170, -170, 170, 170]) {
        await page.mouse.move(cx, cy, { steps: 10 });
        await page.mouse.down();
        await page.mouse.move(cx + dir, cy, { steps: 14 });
        await page.mouse.up();
        await page.waitForTimeout(350);
      }

      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /Add to cart/i }));
      const friesCard = phoneFrame.locator('article:has-text("Loaded Cheese Fries")').first();
      await humanMoveAndClick(page, friesCard.getByRole('button', { name: 'Add' }));
    });

    await runNarratedStep('N06', async () => {
      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /View cart/i }));
      await phoneFrame.locator('[role="dialog"][aria-label="Your Cart"]').waitFor();
      await page.waitForTimeout(600);
    });

    await runNarratedStep('N07', async () => {
      await humanMoveAndClick(
        page,
        phoneFrame.locator('[role="dialog"][aria-label="Your Cart"]').getByRole('button', { name: /Review & Order/i })
      );
      await humanType(page, phoneFrame.getByLabel(/Your Name/i), CUSTOMER_NAME);
      await humanType(page, phoneFrame.getByLabel(/Mobile Number/i), CUSTOMER_PHONE);
      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /Place order/i }));
      await phoneFrame.locator('h1', { hasText: 'Order #' }).waitFor({ timeout: 10000 });
    });

    await runNarratedStep('N08', async () => {
      const card = adminFrame.locator('article:visible', { hasText: CUSTOMER_NAME }).first();
      await card.waitFor({ timeout: 2000 });
      await page.waitForTimeout(800);
    });

    await runNarratedStep('N09', async () => {
      const card = adminFrame.locator('article:visible', { hasText: CUSTOMER_NAME }).first();
      await humanMoveAndClick(page, card.getByRole('button', { name: /^Accept$/i }));
      await page.waitForTimeout(1500);
    });

    await runNarratedStep('N10', async () => {
      await page.waitForTimeout(2000);
      const prepCard = adminFrame.locator('article:visible', { hasText: CUSTOMER_NAME }).first();
      await humanMoveAndClick(page, prepCard.getByRole('button', { name: /Mark Ready/i }));
      await page.waitForTimeout(2000);
    });

    await runNarratedStep('N11', async () => {
      const readyCard = adminFrame.locator('article:visible', { hasText: CUSTOMER_NAME }).first();
      await humanMoveAndClick(page, readyCard.getByRole('button', { name: /Complete Order/i }));
      const compCard = adminFrame.locator('article:visible', { hasText: CUSTOMER_NAME }).first();
      await compCard.locator('select').selectOption('cash');
      await humanMoveAndClick(page, compCard.getByRole('button', { name: 'Customer paid' }));
    });

    await runNarratedStep('N12', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /^Today$/i }));
      await adminFrame.locator('[data-testid="today-paid-revenue-card"]').waitFor();
      await page.waitForTimeout(1000);
    });

    // ─── C. Website Order (UPI + WhatsApp) ───
    await runNarratedStep('N13', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /^Orders$/i }));
      // Reset phone to fresh session and open public homepage / without ?table=
      const phoneHandle = await page.locator('iframe[title^="Customer"]').elementHandle();
      const phoneContentFrame = (await phoneHandle?.contentFrame()) as Frame | null;
      if (!phoneContentFrame) throw new Error('Phone contentFrame missing');
      await phoneContentFrame.evaluate(() => {
        sessionStorage.clear();
        Object.keys(localStorage).forEach(k => {
          if (k.startsWith('gelafehaus-cart-')) localStorage.removeItem(k);
        });
      });
      await phoneContentFrame.goto(`${BASE_URL}/`, { waitUntil: 'networkidle' });
      await phoneFrame.getByRole('button', { name: /Order online/i }).waitFor();
      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /Order online/i }));
    });

    await runNarratedStep('N14', async () => {
      const friesCard = phoneFrame.locator('article:has-text("Loaded Cheese Fries")').first();
      await humanMoveAndClick(page, friesCard.getByRole('button', { name: 'Add' }));
      await page.waitForTimeout(350);
      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /View cart/i }));
      await phoneFrame.locator('[role="dialog"][aria-label="Your Cart"]').waitFor({ state: 'visible', timeout: 5000 });
      await humanMoveAndClick(
        page,
        phoneFrame.locator('[role="dialog"][aria-label="Your Cart"]').getByRole('button', { name: /Review & Order/i })
      );
      await humanType(page, phoneFrame.getByLabel(/Your Name/i), CUSTOMER_NAME);
      await humanType(page, phoneFrame.getByLabel(/Mobile Number/i), CUSTOMER_PHONE);
      await humanMoveAndClick(page, phoneFrame.getByLabel(/Send my order updates on WhatsApp/i));
    });

    await runNarratedStep('N15', async () => {
      await humanMoveAndClick(page, phoneFrame.getByLabel(/I have completed the UPI payment/i));
      await humanMoveAndClick(page, phoneFrame.getByRole('button', { name: /Place order/i }));
      await phoneFrame.locator('h1', { hasText: 'Order #' }).waitFor({ timeout: 10000 });

      const webCard = adminFrame.locator('article:visible', { hasText: 'Website' }).first();
      await webCard.waitFor({ timeout: 2000 });
      await humanMoveAndClick(page, webCard.getByRole('button', { name: /Confirm UPI Paid/i }));
    });

    await runNarratedStep('N16', async () => {
      await page.waitForTimeout(1500);
    });

    await runNarratedStep('N17', async () => {
      const webCard = adminFrame.locator('article:visible', { hasText: 'Website' }).first();
      await humanMoveAndClick(page, webCard.getByRole('button', { name: /^Accept$/i }));
      const prepCard = adminFrame.locator('article:visible', { hasText: 'Website' }).first();
      await humanMoveAndClick(page, prepCard.getByRole('button', { name: /Mark Ready/i }));
      await page.waitForTimeout(800);
    });

    await runNarratedStep('N18', async () => {
      await page.waitForTimeout(3000);
      const readyCard = adminFrame.locator('article:visible', { hasText: 'Website' }).first();
      await humanMoveAndClick(page, readyCard.getByRole('button', { name: /Complete Order/i }));
    });

    // ─── D. Admin Tour ───
    await runNarratedStep('N19', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /Menu Manager/i }));
      await adminFrame.locator('h1', { hasText: /Menu/i }).waitFor();
      await page.waitForTimeout(500);
      // Scroll menu items & edit one price inline if edit button is present
      const editPriceBtn = adminFrame.locator('button[aria-label*="Edit price"]').first();
      if ((await editPriceBtn.count()) > 0) {
        await humanMoveAndClick(page, editPriceBtn);
        await page.waitForTimeout(400);
        const saveBtn = adminFrame.locator('button[aria-label*="Save price"]').first();
        if ((await saveBtn.count()) > 0) await humanMoveAndClick(page, saveBtn);
      }
      await page.waitForTimeout(600);
    });

    await runNarratedStep('N20', async () => {
      const toggleBtn = adminFrame.locator('[role="switch"]').first();
      if ((await toggleBtn.count()) > 0) {
        await humanMoveAndClick(page, toggleBtn);
        await page.waitForTimeout(450);
        await humanMoveAndClick(page, toggleBtn);
      }
      const delBtn = adminFrame.locator('button[aria-label*="Delete"]').first();
      if ((await delBtn.count()) > 0) {
        await humanMoveAndClick(page, delBtn);
        const confirmDel = adminFrame.getByRole('button', { name: /^Delete$/i }).last();
        if ((await confirmDel.count()) > 0) {
          await humanMoveAndClick(page, confirmDel);
          const undoBtn = adminFrame.getByRole('button', { name: /Undo/i }).first();
          if ((await undoBtn.count()) > 0) {
            await page.waitForTimeout(500);
            await humanMoveAndClick(page, undoBtn);
          }
        }
      }
      await page.waitForTimeout(500);
    });

    await runNarratedStep('N21', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /Offers/i }));
      await page.waitForTimeout(1200);
    });

    await runNarratedStep('N22', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /^Today$/i }));
      await adminFrame.locator('[data-testid="today-cash-card"]').waitFor();
      await page.waitForTimeout(1200);
    });

    await runNarratedStep('N23', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /Insights/i }));
      await page.waitForTimeout(2800);
      await humanMoveAndClick(page, adminFrame.getByRole('tab', { name: 'Week' }).or(adminFrame.getByRole('button', { name: 'Week' })));
      await page.waitForTimeout(2800);
      await humanMoveAndClick(page, adminFrame.getByRole('tab', { name: 'Month' }).or(adminFrame.getByRole('button', { name: 'Month' })));
      await page.waitForTimeout(2800);
    });

    await runNarratedStep('N24', async () => {
      await humanMoveAndClick(page, adminFrame.getByRole('link', { name: /^Orders$/i }));
      await page.waitForTimeout(3000);
    });
  } finally {
    const totalDurationSec = (Date.now() - t0) / 1000;
    const video = page.video();
    await context.close();
    await browser.close();

    const rawVideoPath = video ? await video.path() : '';
    const timelinePath = path.join(OUT_DIR, 'timeline.json');
    fs.writeFileSync(timelinePath, JSON.stringify(timeline, null, 2), 'utf-8');

    if (rawVideoPath && fs.existsSync(rawVideoPath) && timeline.length > 0) {
      buildVoiceoverAndVideos(timeline, rawVideoPath, totalDurationSec);
    }

    if (consoleErrors.length > 0 || failedRequests.length > 0) {
      console.error('Console errors:', consoleErrors);
      console.error('Failed requests:', failedRequests);
      process.exitCode = 1;
    }
  }
}

runDemoRecording().catch(err => {
  console.error('Demo recording failed:', err);
  process.exit(1);
});
