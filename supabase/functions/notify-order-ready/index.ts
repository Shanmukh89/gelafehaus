import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.39.0';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

interface NotifyRequest {
  order_id?: string;
  resend?: boolean;
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const supabaseServiceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !supabaseServiceRoleKey) {
      return new Response(
        JSON.stringify({ error: 'Missing Supabase service credentials' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const supabaseAdmin = createClient(supabaseUrl, supabaseServiceRoleKey, {
      auth: { persistSession: false },
    });

    const body = (await req.json()) as NotifyRequest;
    const orderId = body.order_id;
    const isResend = Boolean(body.resend);

    if (!orderId) {
      return new Response(
        JSON.stringify({ error: 'order_id is required' }),
        { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // If invoked from browser for Resend, verify caller is an authenticated admin
    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (isResend && token !== supabaseServiceRoleKey) {
      const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
      if (userErr || !userData?.user) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      const { data: adminRow } = await supabaseAdmin
        .from('admins')
        .select('user_id')
        .eq('user_id', userData.user.id)
        .maybeSingle();
      if (!adminRow) {
        return new Response(JSON.stringify({ error: 'Forbidden: admin only' }), {
          status: 403,
          headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        });
      }
      console.log(`[notify-order-ready] Admin resend requested by ${userData.user.id} for order ${orderId}`);
    }

    // Load order
    const { data: order, error: orderErr } = await supabaseAdmin
      .from('orders')
      .select('id, order_number, customer_name, customer_phone, source, whatsapp_consent, status')
      .eq('id', orderId)
      .single();

    if (orderErr || !order) {
      return new Response(JSON.stringify({ error: 'Order not found' }), {
        status: 404,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Never send on QR orders or without WhatsApp consent
    if (order.source !== 'website' || !order.whatsapp_consent) {
      return new Response(
        JSON.stringify({ skipped: true, reason: 'Not a consented website order' }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // Ensure notification row exists (unique on order_id + type)
    const { data: existingNotif } = await supabaseAdmin
      .from('notifications')
      .select('*')
      .eq('order_id', orderId)
      .eq('type', 'order_ready')
      .maybeSingle();

    if (existingNotif && existingNotif.status === 'sent' && !isResend) {
      return new Response(
        JSON.stringify({ skipped: true, reason: 'Already sent', notification: existingNotif }),
        { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    if (!existingNotif) {
      await supabaseAdmin
        .from('notifications')
        .insert({ order_id: orderId, type: 'order_ready', channel: 'whatsapp', status: 'pending' });
    }

    // Fetch restaurant address, maps link & whatsapp_provider from app_settings
    const { data: settingsRows } = await supabaseAdmin
      .from('app_settings')
      .select('key, value')
      .in('key', ['restaurant_address', 'restaurant_maps_link', 'whatsapp_provider']);

    const settingsMap = new Map<string, string>();
    for (const row of settingsRows || []) {
      if (typeof row.value === 'string') settingsMap.set(row.key, row.value);
    }
    const address =
      settingsMap.get('restaurant_address') ||
      'Gelafehaus, 100 Feet Road, Indiranagar, Bengaluru 560038';
    const mapsLink =
      settingsMap.get('restaurant_maps_link') ||
      'https://maps.google.com/?q=Gelafehaus+Indiranagar+Bengaluru';
    const locationParam = `${address} (${mapsLink})`;

    const provider = (
      settingsMap.get('whatsapp_provider') ||
      Deno.env.get('WHATSAPP_PROVIDER') ||
      'meta'
    ).toLowerCase();
    const waToken = Deno.env.get('WHATSAPP_ACCESS_TOKEN') || '';
    const phoneNumberId = Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') || '';
    const templateName = Deno.env.get('WHATSAPP_TEMPLATE_NAME') || 'order_ready_pickup';
    const templateLang = Deno.env.get('WHATSAPP_TEMPLATE_LANGUAGE') || 'en';

    let providerMessageId: string | null = null;
    let sendError: string | null = null;

    if (provider === 'mock') {
      providerMessageId = `wamid.mock.${Date.now()}`;
    } else if (provider === 'meta') {
      if (!waToken || !phoneNumberId) {
        sendError = 'WhatsApp provider secrets not configured';
      } else {
        try {
          const toDigits = String(order.customer_phone || '').replace(/\D/g, '');
          const payload = {
            messaging_product: 'whatsapp',
            to: toDigits,
            type: 'template',
            template: {
              name: templateName,
              language: { code: templateLang },
              components: [
                {
                  type: 'body',
                  parameters: [
                    { type: 'text', text: String(order.customer_name) },
                    { type: 'text', text: String(order.order_number) },
                    { type: 'text', text: locationParam },
                  ],
                },
              ],
            },
          };

          const res = await fetch(
            `https://graph.facebook.com/v20.0/${phoneNumberId}/messages`,
            {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${waToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify(payload),
            }
          );

          const resJson = await res.json();
          if (!res.ok) {
            const metaMsg = resJson?.error?.message || `Meta API HTTP ${res.status}`;
            sendError = `${metaMsg} [template=${templateName}, lang=${templateLang}]`;
          } else {
            providerMessageId = resJson?.messages?.[0]?.id || null;
          }
        } catch (err: unknown) {
          sendError = err instanceof Error ? err.message : 'Meta API request failed';
        }
      }
    } else {
      sendError = `Unsupported WHATSAPP_PROVIDER: ${provider}`;
    }

    const finalStatus = sendError ? 'failed' : 'sent';
    const { data: updatedNotif } = await supabaseAdmin
      .from('notifications')
      .update({
        status: finalStatus,
        provider_message_id: providerMessageId,
        error: sendError,
        updated_at: new Date().toISOString(),
      })
      .eq('order_id', orderId)
      .eq('type', 'order_ready')
      .select()
      .single();

    return new Response(
      JSON.stringify({
        ok: !sendError,
        status: finalStatus,
        notification: updatedNotif,
      }),
      { status: 200, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Internal Server Error';
    return new Response(
      JSON.stringify({ ok: false, error: msg }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
