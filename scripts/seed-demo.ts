import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { menuItems as seedMenu } from '../src/lib/menu-data';

// ============================================================
// Demo Seeder (STAGING ONLY)
// - Ensures demo admin exists in Auth + public.admins
// - Clears today's orders (today starts at ₹0)
// - Loads 12 menu items with photos & 2 live offers (one ending <1h)
// - Seeds 30 days of historical PAID orders (Cash/UPI, QR/Website, repeat phones)
// - Sets online_payment_required=true & whatsapp_provider='mock'
// ============================================================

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

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
const adminEmail = process.env.DEMO_ADMIN_EMAIL || 'sanmukkh@gmail.com';
const adminPassword = process.env.DEMO_ADMIN_PASSWORD || '';

if (!supabaseUrl || !serviceRoleKey) {
  console.error('Missing SUPABASE_URL (or VITE_SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

if (process.env.NODE_ENV === 'production' && process.env.ALLOW_PROD_DEMO_SEED !== 'true') {
  console.error('Refusing to run demo seed in production without ALLOW_PROD_DEMO_SEED=true.');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { persistSession: false },
});

async function ensureDemoAdmin() {
  if (!adminEmail || !adminPassword) {
    console.warn('Skipping admin user creation: DEMO_ADMIN_EMAIL or DEMO_ADMIN_PASSWORD not set.');
    return;
  }

  const { data: listData, error: listErr } = await supabase.auth.admin.listUsers({
    page: 1,
    perPage: 200,
  });
  if (listErr) throw listErr;

  let userId = listData.users.find(
    u => u.email?.toLowerCase() === adminEmail.toLowerCase()
  )?.id;

  if (!userId) {
    const { data: created, error: createErr } = await supabase.auth.admin.createUser({
      email: adminEmail,
      password: adminPassword,
      email_confirm: true,
    });
    if (createErr) throw createErr;
    userId = created.user.id;
  } else {
    await supabase.auth.admin.updateUserById(userId, {
      password: adminPassword,
      email_confirm: true,
    });
  }

  const { error: adminErr } = await supabase
    .from('admins')
    .upsert({ user_id: userId }, { onConflict: 'user_id' });
  if (adminErr) throw adminErr;
  console.log(`Verified demo admin ${adminEmail} in Auth and public.admins.`);
}

async function seedDemo() {
  await ensureDemoAdmin();

  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  console.log(`Resetting orders for ${todayIst} and historical demo orders...`);

  // 1. Clear today's orders & previous historical demo orders (keep today at ₹0)
  const { error: delTodayErr } = await supabase
    .from('orders')
    .delete()
    .eq('order_date', todayIst);
  if (delTodayErr) throw delTodayErr;

  await supabase.from('daily_order_counters').delete().eq('order_date', todayIst);

  // Also clear past 35 days of historical orders so re-seeding is clean and deterministic
  const cutoff = new Date(Date.now() - 35 * 24 * 60 * 60 * 1000).toISOString().split('T')[0];
  await supabase.from('orders').delete().lt('order_date', todayIst).gte('order_date', cutoff);

  // 2. Ensure tables 01..15 exist and are active
  const tables = Array.from({ length: 15 }, (_, i) => ({
    number: String(i + 1).padStart(2, '0'),
    is_active: true,
  }));
  const { error: tablesErr } = await supabase
    .from('tables')
    .upsert(tables, { onConflict: 'number' });
  if (tablesErr) throw tablesErr;

  const { data: tableRows } = await supabase.from('tables').select('id, number');
  const tableIds = (tableRows || []).map(t => t.id);

  // 3. Ensure categories & 12 menu items exist with photos
  const categoryNames = ['burgers', 'sides', 'shakes', 'drinks'];
  const catMap = new Map<string, string>();
  const { data: existingCats } = await supabase.from('categories').select('id, name');
  for (const c of existingCats || []) {
    catMap.set(String(c.name).toLowerCase(), c.id);
  }

  for (let i = 0; i < categoryNames.length; i++) {
    const name = categoryNames[i];
    if (!catMap.has(name)) {
      const { data: inserted, error: catErr } = await supabase
        .from('categories')
        .insert({ name, sort_order: i })
        .select('id')
        .single();
      if (catErr) throw catErr;
      catMap.set(name, inserted.id);
    }
  }

  const seededItems: Array<{ id: string; name: string; price: number }> = [];
  for (let i = 0; i < seedMenu.length; i++) {
    const item = seedMenu[i];
    const categoryId = catMap.get(item.category);
    if (!categoryId) continue;

    const { data: existingItem } = await supabase
      .from('menu_items')
      .select('id')
      .eq('name', item.name)
      .maybeSingle();

    if (existingItem) {
      await supabase
        .from('menu_items')
        .update({
          image_url: item.image,
          price_paise: item.price,
          is_available: item.available,
          deleted_at: null,
        })
        .eq('id', existingItem.id);
      seededItems.push({ id: existingItem.id, name: item.name, price: item.price });
    } else {
      const { data: insItem } = await supabase
        .from('menu_items')
        .insert({
          category_id: categoryId,
          name: item.name,
          description: item.description,
          image_url: item.image,
          price_paise: item.price,
          is_available: item.available,
          sort_order: i,
        })
        .select('id')
        .single();
      if (insItem) seededItems.push({ id: insItem.id, name: item.name, price: item.price });
    }
  }

  // 4. Create 2 live offers (one ending within the hour, one ending in 24h)
  const now = new Date();
  const in45Mins = new Date(now.getTime() + 45 * 60 * 1000);
  const in24Hours = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const offerTargets = [
    { name: 'The Classic Smash', label: 'Flash Hour Deal', offerPrice: 19900, endsAt: in45Mins },
    { name: 'Loaded Cheese Fries', label: 'Combo Deal', offerPrice: 11900, endsAt: in24Hours },
  ];

  await supabase.from('offers').update({ is_active: false }).eq('is_active', true);

  for (const target of offerTargets) {
    const row = seededItems.find(m => m.name === target.name);
    if (row) {
      await supabase.from('offers').insert({
        menu_item_id: row.id,
        label: target.label,
        offer_price_paise: target.offerPrice,
        starts_at: now.toISOString(),
        ends_at: target.endsAt.toISOString(),
        is_active: true,
      });
    }
  }

  // 5. App Settings: online_payment_required=true and whatsapp_provider='mock'
  await supabase.from('app_settings').upsert(
    [
      { key: 'online_payment_required', value: true },
      { key: 'whatsapp_provider', value: 'mock' },
    ],
    { onConflict: 'key' }
  );

  // 6. Seed 30 days of historical PAID orders (mixed Cash/UPI, QR/Website, repeat phones, varied hours)
  const customerPool = [
    { name: 'Aarav', phone: '+919811112201' },
    { name: 'Diya', phone: '+919811112202' },
    { name: 'Rohan', phone: '+919811112203' },
    { name: 'Meera', phone: '+919811112204' },
    { name: 'Kabir', phone: '+919811112205' },
    { name: 'Ananya', phone: '+919811112206' },
  ];
  const hoursPool = [12, 13, 15, 18, 19, 20, 21];

  let seededHistoricalCount = 0;
  for (let daysAgo = 1; daysAgo <= 30; daysAgo++) {
    const baseDate = new Date(now.getTime() - daysAgo * 24 * 60 * 60 * 1000);
    const isWeekend = baseDate.getDay() === 0 || baseDate.getDay() === 6;
    const ordersForDay = isWeekend ? 5 : 3;

    for (let k = 0; k < ordersForDay; k++) {
      const cust = customerPool[(daysAgo + k) % customerPool.length];
      const isWebsite = (daysAgo + k) % 3 === 0;
      const method = isWebsite ? 'upi' : (daysAgo + k) % 2 === 0 ? 'cash' : 'upi';
      const itemA = seededItems[(daysAgo + k) % seededItems.length];
      const itemB = seededItems[(daysAgo + k + 3) % seededItems.length];
      const totalPaise = itemA.price + itemB.price;

      const hour = hoursPool[(daysAgo + k * 2) % hoursPool.length];
      const orderTs = new Date(baseDate);
      orderTs.setHours(hour, (k * 13) % 60, 0, 0);
      const orderDateStr = orderTs.toISOString().split('T')[0];
      const paidTs = new Date(orderTs.getTime() + 12 * 60 * 1000).toISOString();

      const { data: ord, error: ordErr } = await supabase
        .from('orders')
        .insert({
          order_number: 101 + k,
          order_date: orderDateStr,
          table_id: isWebsite ? null : tableIds[(daysAgo + k) % tableIds.length],
          customer_name: cust.name,
          customer_phone: cust.phone,
          source: isWebsite ? 'website' : 'qr',
          whatsapp_consent: isWebsite,
          status: 'completed',
          payment_status: 'paid',
          payment_method: method,
          paid_at: paidTs,
          total_paise: totalPaise,
          idempotency_key: crypto.randomUUID(),
          created_at: orderTs.toISOString(),
          updated_at: paidTs,
        })
        .select('id')
        .single();

      if (ordErr) throw ordErr;

      await supabase.from('order_items').insert([
        {
          order_id: ord.id,
          menu_item_id: itemA.id,
          name_snapshot: itemA.name,
          unit_price_paise: itemA.price,
          quantity: 1,
        },
        {
          order_id: ord.id,
          menu_item_id: itemB.id,
          name_snapshot: itemB.name,
          unit_price_paise: itemB.price,
          quantity: 1,
        },
      ]);

      await supabase.from('payments').insert({
        order_id: ord.id,
        amount_paise: totalPaise,
        method,
        status: 'confirmed',
        recorded_at: paidTs,
      });

      seededHistoricalCount++;
    }
  }

  console.log(
    `Demo seed complete: 15 tables, ${seededItems.length} menu items, 2 live offers, ${seededHistoricalCount} historical paid orders, 0 today orders.`
  );
}

seedDemo().catch(err => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
