-- ============================================================
-- Migration: Website Orders, App Settings & WhatsApp Notifications
-- ============================================================

-- 1. Orders: add source, whatsapp_consent, session_id; allow nullable table_id for website orders
alter table public.orders
  add column if not exists source text not null default 'qr' check (source in ('qr', 'website')),
  add column if not exists whatsapp_consent boolean not null default false,
  add column if not exists session_id uuid null;

alter table public.orders
  alter column table_id drop not null;

alter table public.orders
  drop constraint if exists orders_qr_requires_table_check;

alter table public.orders
  add constraint orders_qr_requires_table_check
  check (source = 'website' or table_id is not null);

create index if not exists idx_orders_source_created_at
  on public.orders (source, created_at desc);

-- 2. App Settings (restaurant address, maps link, online_payment_required)
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

drop policy if exists "Public can read app settings" on public.app_settings;
create policy "Public can read app settings"
  on public.app_settings
  for select
  to anon, authenticated
  using (key in ('online_payment_required', 'restaurant_address', 'restaurant_maps_link'));

drop policy if exists "Admins full access to app settings" on public.app_settings;
create policy "Admins full access to app settings"
  on public.app_settings
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

insert into public.app_settings (key, value)
values
  ('online_payment_required', 'true'::jsonb),
  ('restaurant_address', '"Gelafehaus, 100 Feet Road, Indiranagar, Bengaluru 560038"'::jsonb),
  ('restaurant_maps_link', '"https://maps.google.com/?q=Gelafehaus+Indiranagar+Bengaluru"'::jsonb)
on conflict (key) do nothing;

-- 3. Notifications table (at most one notification per order + type)
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.orders(id) on delete cascade,
  type text not null default 'order_ready',
  channel text not null default 'whatsapp' check (channel in ('whatsapp')),
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed')),
  provider_message_id text null,
  error text null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint notifications_order_type_unique unique (order_id, type)
);

alter table public.notifications enable row level security;

drop policy if exists "Admins full access to notifications" on public.notifications;
create policy "Admins full access to notifications"
  on public.notifications
  for all
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

create index if not exists idx_notifications_order_id on public.notifications (order_id);

do $$
begin
  alter publication supabase_realtime add table public.notifications;
exception when duplicate_object or undefined_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.app_settings;
exception when duplicate_object or undefined_object then null;
end $$;

-- 4. Update place_order() to support source ('qr' | 'website') and whatsapp_consent
drop function if exists public.place_order(text, text, jsonb, uuid, text);

create or replace function public.place_order(
  p_table text,
  p_customer_name text,
  p_items jsonb,
  p_idempotency_key uuid,
  p_customer_phone text default null,
  p_source text default 'qr',
  p_whatsapp_consent boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_existing_order jsonb;
  v_source text := coalesce(nullif(trim(p_source), ''), 'qr');
  v_table_id uuid := null;
  v_table_is_active boolean;
  v_trimmed_name text;
  v_clean_phone text;
  v_order_number int;
  v_order_id uuid;
  v_order_total int := 0;
  v_today_ist date := (now() at time zone 'Asia/Kolkata')::date;

  v_line jsonb;
  v_qty int;
  v_notes text;
  v_item_id_text text;
  v_item_id uuid;
  v_offer_id_text text;
  v_offer_id uuid;
  v_item_rec record;
  v_offer_rec record;

  v_opt_json jsonb;
  v_opt_id_json jsonb;
  v_opt_id uuid;
  v_opt_ids uuid[];
  v_opt_rec record;

  v_group record;
  v_selected_count int;
  v_distinct_count int;

  v_line_unit_price int;
  v_base_unit_price int;
  v_line_total int;
  v_order_item_id uuid;
begin
  if v_source not in ('qr', 'website') then
    raise exception 'INVALID_SOURCE: Source must be qr or website';
  end if;

  -- 1. Idempotency Check
  select jsonb_build_object(
    'order_id', id,
    'order_number', order_number,
    'total_paise', total_paise,
    'status', status,
    'source', source
  )
  into v_existing_order
  from public.orders
  where idempotency_key = p_idempotency_key;

  if found then
    return v_existing_order;
  end if;

  -- 2. Validate Table (only for QR orders; ignored for website orders)
  if v_source = 'qr' then
    if p_table is null or trim(p_table) = '' then
      raise exception 'INVALID_TABLE: Table number is required';
    end if;

    select id, is_active
    into v_table_id, v_table_is_active
    from public.tables
    where number = trim(p_table);

    if not found then
      raise exception 'INVALID_TABLE: Table % does not exist', trim(p_table);
    end if;

    if not v_table_is_active then
      raise exception 'INVALID_TABLE: Table % is not active', trim(p_table);
    end if;
  else
    v_table_id := null;
  end if;

  -- 3. Validate Customer Name
  v_trimmed_name := trim(p_customer_name);
  if v_trimmed_name is null or length(v_trimmed_name) = 0 then
    raise exception 'INVALID_CUSTOMER_NAME: Customer name is required';
  end if;

  if length(v_trimmed_name) > 60 then
    raise exception 'INVALID_CUSTOMER_NAME: Customer name cannot exceed 60 characters';
  end if;

  -- 4. Validate Indian 10-digit Phone Number
  if p_customer_phone is null or trim(p_customer_phone) = '' then
    raise exception 'INVALID_PHONE: Mobile number is required';
  end if;

  v_clean_phone := regexp_replace(trim(p_customer_phone), '^(\+91|91)?[\s\-]*', '');
  v_clean_phone := regexp_replace(v_clean_phone, '[\s\-]', '', 'g');

  if v_clean_phone !~ '^[6-9][0-9]{9}$' then
    raise exception 'INVALID_PHONE: Enter a valid 10-digit Indian mobile number';
  end if;

  -- 5. Validate Items Array (1-30 lines)
  if p_items is null or jsonb_typeof(p_items) != 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'INVALID_ITEMS: Order must contain at least 1 item';
  end if;

  if jsonb_array_length(p_items) > 30 then
    raise exception 'INVALID_ITEMS: Order cannot exceed 30 items';
  end if;

  -- Pre-validate all lines and calculate total price
  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line->>'quantity')::int;
    if v_qty is null or v_qty < 1 or v_qty > 20 then
      raise exception 'INVALID_QUANTITY: Quantity must be between 1 and 20';
    end if;

    v_notes := trim(v_line->>'notes');
    if v_notes is not null and length(v_notes) > 140 then
      raise exception 'INVALID_NOTES: Notes cannot exceed 140 characters';
    end if;

    v_item_id_text := coalesce(v_line->>'menu_item_id', v_line->>'menuItemId');
    if v_item_id_text is null or trim(v_item_id_text) = '' then
      raise exception 'INVALID_ITEMS: menu_item_id is required for each line';
    end if;
    v_item_id := v_item_id_text::uuid;

    select id, name, price_paise, is_available, deleted_at
    into v_item_rec
    from public.menu_items
    where id = v_item_id;

    if not found or v_item_rec.deleted_at is not null then
      raise exception 'ITEM_NOT_FOUND: Menu item % not found', v_item_id;
    end if;

    if not v_item_rec.is_available then
      raise exception 'ITEM_UNAVAILABLE: % is sold out', v_item_rec.name;
    end if;

    v_base_unit_price := v_item_rec.price_paise;
    v_offer_id_text := coalesce(v_line->>'offer_id', v_line->>'offerId');
    if v_offer_id_text is not null and trim(v_offer_id_text) != '' then
      v_offer_id := v_offer_id_text::uuid;
      select id, menu_item_id, offer_price_paise, starts_at, ends_at, is_active
      into v_offer_rec
      from public.offers
      where id = v_offer_id;

      if not found or v_offer_rec.menu_item_id != v_item_rec.id or not v_offer_rec.is_active
         or now() < v_offer_rec.starts_at or now() >= v_offer_rec.ends_at then
        raise exception 'OFFER_EXPIRED: The offer for % is no longer active', v_item_rec.name;
      end if;

      v_base_unit_price := v_offer_rec.offer_price_paise;
    end if;

    v_opt_ids := array[]::uuid[];
    v_opt_json := coalesce(v_line->'option_ids', v_line->'optionIds');
    if v_opt_json is not null and jsonb_typeof(v_opt_json) = 'array' then
      for v_opt_id_json in select * from jsonb_array_elements(v_opt_json)
      loop
        v_opt_id := (v_opt_id_json#>>'{}')::uuid;
        v_opt_ids := array_append(v_opt_ids, v_opt_id);
      end loop;
    end if;

    if array_length(v_opt_ids, 1) > 0 then
      foreach v_opt_id in array v_opt_ids
      loop
        select o.id, o.name, o.price_paise, o.is_available, og.menu_item_id
        into v_opt_rec
        from public.options o
        join public.option_groups og on og.id = o.option_group_id
        where o.id = v_opt_id;

        if not found or v_opt_rec.menu_item_id != v_item_rec.id then
          raise exception 'INVALID_OPTION_FOR_ITEM: Option % does not belong to %', v_opt_id, v_item_rec.name;
        end if;

        if not v_opt_rec.is_available then
          raise exception 'OPTION_UNAVAILABLE: Option % is currently unavailable', v_opt_rec.name;
        end if;
      end loop;
    end if;

    for v_group in
      select id, name, type, is_required, max_select
      from public.option_groups
      where menu_item_id = v_item_rec.id
    loop
      select count(*), count(distinct o.id)
      into v_selected_count, v_distinct_count
      from public.options o
      where o.option_group_id = v_group.id
        and o.id = any(v_opt_ids);

      if v_group.is_required and v_selected_count = 0 then
        raise exception 'MISSING_REQUIRED_OPTION: Selection required for % (%)', v_group.name, v_item_rec.name;
      end if;

      if v_group.type = 'single' and v_selected_count > 1 then
        raise exception 'INVALID_OPTION_COUNT: Only 1 option allowed for %', v_group.name;
      end if;

      if v_group.type = 'multi' and v_group.max_select is not null and v_selected_count > v_group.max_select then
        raise exception 'MAX_OPTIONS_EXCEEDED: Maximum % selections allowed for %', v_group.max_select, v_group.name;
      end if;
    end loop;

    select coalesce(sum(o.price_paise), 0)
    into v_line_unit_price
    from public.options o
    where o.id = any(v_opt_ids);

    v_line_unit_price := v_base_unit_price + v_line_unit_price;
    v_line_total := v_line_unit_price * v_qty;
    v_order_total := v_order_total + v_line_total;
  end loop;

  -- 6. Daily Sequential Order Number (starts at 101)
  insert into public.daily_order_counters (order_date, last_number)
  values (v_today_ist, 101)
  on conflict (order_date) do update
    set last_number = public.daily_order_counters.last_number + 1
  returning last_number into v_order_number;

  -- 7. Insert Order
  insert into public.orders (
    order_number,
    order_date,
    table_id,
    customer_name,
    customer_phone,
    source,
    whatsapp_consent,
    status,
    total_paise,
    idempotency_key
  ) values (
    v_order_number,
    v_today_ist,
    v_table_id,
    v_trimmed_name,
    '+91' || v_clean_phone,
    v_source,
    coalesce(p_whatsapp_consent, false),
    'received',
    v_order_total,
    p_idempotency_key
  )
  returning id into v_order_id;

  -- 8. Insert Order Items & Options
  for v_line in select * from jsonb_array_elements(p_items)
  loop
    v_qty := (v_line->>'quantity')::int;
    v_notes := trim(v_line->>'notes');
    v_item_id := (coalesce(v_line->>'menu_item_id', v_line->>'menuItemId'))::uuid;

    select id, name, price_paise into v_item_rec from public.menu_items where id = v_item_id;
    v_base_unit_price := v_item_rec.price_paise;

    v_offer_id_text := coalesce(v_line->>'offer_id', v_line->>'offerId');
    if v_offer_id_text is not null and trim(v_offer_id_text) != '' then
      v_offer_id := v_offer_id_text::uuid;
      select offer_price_paise into v_offer_rec from public.offers where id = v_offer_id;
      if found then
        v_base_unit_price := v_offer_rec.offer_price_paise;
      end if;
    end if;

    v_opt_ids := array[]::uuid[];
    v_opt_json := coalesce(v_line->'option_ids', v_line->'optionIds');
    if v_opt_json is not null and jsonb_typeof(v_opt_json) = 'array' then
      for v_opt_id_json in select * from jsonb_array_elements(v_opt_json)
      loop
        v_opt_ids := array_append(v_opt_ids, (v_opt_id_json#>>'{}')::uuid);
      end loop;
    end if;

    insert into public.order_items (
      order_id,
      menu_item_id,
      name_snapshot,
      unit_price_paise,
      quantity,
      notes
    ) values (
      v_order_id,
      v_item_rec.id,
      v_item_rec.name,
      v_base_unit_price,
      v_qty,
      v_notes
    )
    returning id into v_order_item_id;

    if array_length(v_opt_ids, 1) > 0 then
      insert into public.order_item_options (
        order_item_id,
        option_id,
        name_snapshot,
        price_paise
      )
      select v_order_item_id, o.id, o.name, o.price_paise
      from public.options o
      where o.id = any(v_opt_ids);
    end if;
  end loop;

  return jsonb_build_object(
    'order_id', v_order_id,
    'order_number', v_order_number,
    'total_paise', v_order_total,
    'status', 'received',
    'source', v_source
  );
end;
$$;

revoke execute on function public.place_order(text, text, jsonb, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.place_order(text, text, jsonb, uuid, text, text, boolean) to service_role;

-- 5. Update update_order_status() to create pending notification & trigger notify-order-ready via pg_net
-- Provider failures never block the status change.
create or replace function public.update_order_status(
  p_order_id uuid,
  p_status text,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order record;
  v_trimmed_reason text := trim(p_reason);
  v_supabase_url text;
  v_service_key text;
  v_notif_id uuid;
begin
  if not public.is_admin() then
    raise exception 'UNAUTHORIZED: Admin access required';
  end if;

  select id, status, source, whatsapp_consent
  into v_order
  from public.orders
  where id = p_order_id;

  if not found then
    raise exception 'ORDER_NOT_FOUND: Order % not found', p_order_id;
  end if;

  if v_order.status = 'received' and p_status not in ('preparing', 'rejected') then
    raise exception 'INVALID_STATUS_TRANSITION: Cannot transition order from % to %', v_order.status, p_status;
  elsif v_order.status = 'preparing' and p_status != 'ready' then
    raise exception 'INVALID_STATUS_TRANSITION: Cannot transition order from % to %', v_order.status, p_status;
  elsif v_order.status = 'ready' and p_status != 'completed' then
    raise exception 'INVALID_STATUS_TRANSITION: Cannot transition order from % to %', v_order.status, p_status;
  elsif v_order.status in ('completed', 'rejected') then
    raise exception 'INVALID_STATUS_TRANSITION: Order is already % and cannot be updated', v_order.status;
  end if;

  if p_status = 'rejected' then
    if v_trimmed_reason is null or length(v_trimmed_reason) = 0 then
      raise exception 'REJECTION_REASON_REQUIRED: A reason is required when rejecting an order';
    end if;
  else
    v_trimmed_reason := null;
  end if;

  update public.orders
  set
    status = p_status,
    reject_reason = v_trimmed_reason,
    updated_at = now()
  where id = p_order_id;

  -- Trigger WhatsApp notification ONLY when website order moves to ready & consent was given
  if p_status = 'ready' and v_order.source = 'website' and v_order.whatsapp_consent = true then
    begin
      insert into public.notifications (order_id, type, channel, status)
      values (p_order_id, 'order_ready', 'whatsapp', 'pending')
      on conflict (order_id, type) do nothing
      returning id into v_notif_id;

      if v_notif_id is not null then
        v_supabase_url := current_setting('app.settings.supabase_url', true);
        v_service_key := current_setting('app.settings.service_role_key', true);
        if v_supabase_url is not null and v_service_key is not null then
          perform net.http_post(
            url := v_supabase_url || '/functions/v1/notify-order-ready',
            headers := jsonb_build_object(
              'Content-Type', 'application/json',
              'Authorization', 'Bearer ' || v_service_key
            ),
            body := jsonb_build_object('order_id', p_order_id)
          );
        end if;
      end if;
    exception when others then
      -- Provider/webhook failures must never block the status change
      null;
    end;
  end if;

  return jsonb_build_object(
    'order_id', p_order_id,
    'status', p_status,
    'reject_reason', v_trimmed_reason
  );
end;
$$;

grant execute on function public.update_order_status(uuid, text, text) to authenticated;
