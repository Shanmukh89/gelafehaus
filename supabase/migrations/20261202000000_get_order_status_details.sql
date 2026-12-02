-- Update get_order_status() to include source, table_number, payment_status, payment_method, reject_reason, and whatsapp_consent
drop function if exists public.get_order_status(uuid);

create or replace function public.get_order_status(p_order_id uuid)
returns table (
  order_number int,
  status text,
  customer_name text,
  total_paise int,
  source text,
  table_number text,
  payment_status text,
  payment_method text,
  reject_reason text,
  whatsapp_consent boolean,
  items json
)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  return query
  select
    o.order_number,
    o.status,
    o.customer_name,
    o.total_paise,
    o.source,
    t.number as table_number,
    o.payment_status,
    o.payment_method,
    o.reject_reason,
    o.whatsapp_consent,
    coalesce(
      (
        select json_agg(
          json_build_object(
            'id', oi.id,
            'name', oi.name_snapshot,
            'unit_price_paise', oi.unit_price_paise,
            'quantity', oi.quantity,
            'notes', oi.notes,
            'options', coalesce(
              (
                select json_agg(
                  json_build_object(
                    'name', oio.name_snapshot,
                    'price_paise', oio.price_paise
                  )
                  order by oio.name_snapshot
                )
                from public.order_item_options oio
                where oio.order_item_id = oi.id
              ),
              '[]'::json
            )
          )
          order by oi.id
        )
        from public.order_items oi
        where oi.order_id = o.id
      ),
      '[]'::json
    ) as items
  from public.orders o
  left join public.tables t on t.id = o.table_id
  where o.id = p_order_id;
end;
$$;

grant execute on function public.get_order_status(uuid) to anon, authenticated;
