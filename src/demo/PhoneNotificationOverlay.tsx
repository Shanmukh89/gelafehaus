import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';

interface BannerData {
  orderNumber: number;
  customerName: string;
}

/**
 * Demo-only iPhone overlay that listens for `notifications` rows
 * matching website orders and slides down an iOS-style WhatsApp banner
 * when `status` transitions to `sent`.
 */
export default function PhoneNotificationOverlay({
  activeOrderId,
  customerName,
  orderNumber,
}: {
  activeOrderId: string | null;
  customerName: string;
  orderNumber: number | null;
}) {
  const [banner, setBanner] = useState<BannerData | null>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!activeOrderId) return;

    let hideTimer: ReturnType<typeof setTimeout> | null = null;

    const showBanner = (name: string, num: number) => {
      setBanner({ customerName: name, orderNumber: num });
      setVisible(true);
      if (hideTimer) clearTimeout(hideTimer);
      hideTimer = setTimeout(() => {
        setVisible(false);
      }, 5000);
    };

    const channel = supabase
      .channel(`demo_notif_${activeOrderId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `order_id=eq.${activeOrderId}`,
        },
        payload => {
          const row = payload.new as { status?: string } | undefined;
          if (row?.status === 'sent' && orderNumber) {
            showBanner(customerName, orderNumber);
          }
        }
      )
      .subscribe();

    return () => {
      if (hideTimer) clearTimeout(hideTimer);
      supabase.removeChannel(channel);
    };
  }, [activeOrderId, customerName, orderNumber]);

  if (!banner) return null;

  return (
    <div
      style={{
        position: 'absolute',
        top: '50px',
        left: '14px',
        right: '14px',
        zIndex: 50,
        pointerEvents: 'none',
        transform: visible ? 'translateY(0)' : 'translateY(-140%)',
        opacity: visible ? 1 : 0,
        transition: 'transform 350ms cubic-bezier(0.16, 1, 0.3, 1), opacity 250ms ease',
      }}
    >
      <div
        style={{
          background: 'rgba(28, 25, 23, 0.94)',
          color: '#FFFFFF',
          borderRadius: '18px',
          padding: '12px 14px',
          boxShadow: '0 12px 32px rgba(0, 0, 0, 0.32)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
        }}
      >
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            fontSize: '11px',
            color: 'rgba(255, 255, 255, 0.7)',
            fontWeight: 600,
            marginBottom: '3px',
          }}
        >
          <span>Gelafehaus</span>
          <span>now</span>
        </div>
        <div style={{ fontSize: '13px', fontWeight: 700, marginBottom: '2px' }}>
          Order ready
        </div>
        <div style={{ fontSize: '12px', lineHeight: 1.35, color: 'rgba(255, 255, 255, 0.9)' }}>
          Hello {banner.customerName}, your Gelafehaus order #{banner.orderNumber} is ready for
          pickup. For home delivery, please book a Rapido driver to collect it and share your order
          number with the driver.
        </div>
      </div>
    </div>
  );
}
