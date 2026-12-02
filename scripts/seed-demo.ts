import { createClient } from '@supabase/supabase-js';
import { menuItems as seedMenu } from '../src/lib/menu-data';

// ============================================================
// Demo Seeder (STAGING ONLY)
// Resets today's orders and loads 12 menu items + 2 live offers.
// Usage: npx tsx scripts/seed-demo.ts
// ============================================================

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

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

async function seedDemo() {
  const todayIst = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());

  console.log(`Resetting orders for ${todayIst} on ${supabaseUrl}...`);

  // 1. Reset today's orders and daily counter
  const { error: delOrdersErr } = await supabase
    .from('orders')
    .delete()
    .eq('order_date', todayIst);
  if (delOrdersErr) throw delOrdersErr;

  await supabase.from('daily_order_counters').delete().eq('order_date', todayIst);

  // 2. Ensure tables 01..15 exist and are active
  const tables = Array.from({ length: 15 }, (_, i) => ({
    number: String(i + 1).padStart(2, '0'),
    is_active: true,
  }));
  const { error: tablesErr } = await supabase
    .from('tables')
    .upsert(tables, { onConflict: 'number' });
  if (tablesErr) throw tablesErr;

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
    } else {
      await supabase.from('menu_items').insert({
        category_id: categoryId,
        name: item.name,
        description: item.description,
        image_url: item.image,
        price_paise: item.price,
        is_available: item.available,
        sort_order: i,
      });
    }
  }

  // 4. Create 2 live offers (24-hour window)
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const offerTargets = [
    { name: 'The Classic Smash', label: 'Chef Special', offerPrice: 19900 },
    { name: 'Loaded Cheese Fries', label: 'Combo Deal', offerPrice: 11900 },
  ];

  await supabase.from('offers').update({ is_active: false }).eq('is_active', true);

  for (const target of offerTargets) {
    const { data: menuRow } = await supabase
      .from('menu_items')
      .select('id')
      .eq('name', target.name)
      .maybeSingle();

    if (menuRow) {
      await supabase.from('offers').insert({
        menu_item_id: menuRow.id,
        label: target.label,
        offer_price_paise: target.offerPrice,
        starts_at: now.toISOString(),
        ends_at: tomorrow.toISOString(),
        is_active: true,
      });
    }
  }

  console.log('Demo seed complete: 15 tables, 12 menu items, 2 live offers, 0 today orders.');
}

seedDemo().catch(err => {
  console.error('Demo seed failed:', err);
  process.exit(1);
});
