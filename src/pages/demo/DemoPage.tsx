import { useEffect, useRef, useState, useCallback } from 'react';
import { RotateCcw } from 'lucide-react';
import { supabase } from '../../lib/supabase';
import PhoneNotificationOverlay from '../../demo/PhoneNotificationOverlay';

const IPAD_WIDTH = 1180;
const IPAD_HEIGHT = 820;
const IPHONE_WIDTH = 393;
const IPHONE_HEIGHT = 852;
const DEVICE_GAP = 80;

// Approximate outer frame dimensions (screen + bezels + labels)
const STAGE_WIDTH = (IPAD_WIDTH + 48) + DEVICE_GAP + (IPHONE_WIDTH + 36);
const STAGE_HEIGHT = Math.max(IPAD_HEIGHT + 48, IPHONE_HEIGHT + 36) + 72;

const TABLE_SEQUENCE = ['07', '08', '09', '10', '11', '12', '01', '02', '05'];

function injectPhoneTouchBridge(iframe: HTMLIFrameElement | null) {
  if (!iframe) return;
  try {
    const doc = iframe.contentDocument;
    const win = iframe.contentWindow;
    if (!doc || !win) return;
    if (doc.getElementById('demo-touch-bridge-style')) return;

    const style = doc.createElement('style');
    style.id = 'demo-touch-bridge-style';
    style.textContent = `
      :root {
        --demo-safe-top: 47px;
        --demo-safe-bottom: 34px;
      }
      html {
        background-color: #FAF7F2 !important;
      }
      body {
        padding-top: 47px !important;
        padding-bottom: 34px !important;
        min-height: 100dvh !important;
        box-sizing: border-box !important;
      }
      .min-h-screen {
        min-height: calc(100dvh - 81px) !important;
      }
      .fixed.bottom-0 {
        bottom: 34px !important;
      }
      .fixed.bottom-4 {
        bottom: calc(1rem + 34px) !important;
      }
      .fixed.bottom-6 {
        bottom: calc(1.5rem + 34px) !important;
      }
      html, body, * {
        cursor: none !important;
        -webkit-user-select: none !important;
        user-select: none !important;
      }
      html::-webkit-scrollbar, body::-webkit-scrollbar, *::-webkit-scrollbar {
        display: none !important;
        width: 0 !important;
        height: 0 !important;
      }
      html, body, * {
        scrollbar-width: none !important;
      }
      #demo-touch-dot {
        position: fixed;
        width: 22px;
        height: 22px;
        border-radius: 9999px;
        background: rgba(228, 87, 46, 0.28);
        border: 2px solid rgba(255, 255, 255, 0.9);
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.35);
        pointer-events: none;
        transform: translate(-50%, -50%);
        z-index: 2147483647;
        opacity: 0;
        transition: opacity 120ms ease, transform 80ms ease;
      }
      #demo-touch-dot.active {
        transform: translate(-50%, -50%) scale(0.82);
        background: rgba(228, 87, 46, 0.55);
      }
    `;
    doc.head.appendChild(style);

    const dot = doc.createElement('div');
    dot.id = 'demo-touch-dot';
    doc.body.appendChild(dot);

    let isDown = false;
    let hasDragged = false;
    let startX = 0;
    let startY = 0;
    let lastX = 0;
    let lastY = 0;
    let totalDx = 0;
    let scrollTargetX: Element | null = null;
    let scrollTargetY: Element | null = null;

    const findScrollable = (startEl: EventTarget | null, axis: 'x' | 'y'): Element | null => {
      let el = startEl instanceof Element ? startEl : null;
      while (el && el !== doc.body && el !== doc.documentElement) {
        const cs = win.getComputedStyle(el);
        if (axis === 'x') {
          if (
            (cs.overflowX === 'auto' || cs.overflowX === 'scroll') &&
            el.scrollWidth > el.clientWidth + 4
          ) {
            return el;
          }
        } else {
          if (
            (cs.overflowY === 'auto' || cs.overflowY === 'scroll') &&
            el.scrollHeight > el.clientHeight + 4
          ) {
            return el;
          }
        }
        el = el.parentElement;
      }
      return null;
    };

    doc.addEventListener('mousemove', e => {
      dot.style.left = `${e.clientX}px`;
      dot.style.top = `${e.clientY}px`;
      dot.style.opacity = '1';

      if (!isDown) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      totalDx = e.clientX - startX;

      if (Math.abs(e.clientX - startX) > 6 || Math.abs(e.clientY - startY) > 6) {
        hasDragged = true;
      }

      if (hasDragged) {
        if (scrollTargetX && Math.abs(dx) >= Math.abs(dy)) {
          scrollTargetX.scrollLeft -= dx;
        } else if (scrollTargetY) {
          scrollTargetY.scrollTop -= dy;
        } else {
          win.scrollBy(0, -dy);
        }
      }
    });

    doc.addEventListener('mouseleave', () => {
      dot.style.opacity = '0';
      isDown = false;
      dot.classList.remove('active');
    });

    doc.addEventListener('mousedown', e => {
      if (e.button !== 0) return;
      isDown = true;
      hasDragged = false;
      startX = e.clientX;
      startY = e.clientY;
      lastX = e.clientX;
      lastY = e.clientY;
      totalDx = 0;
      scrollTargetX = findScrollable(e.target, 'x');
      scrollTargetY = findScrollable(e.target, 'y');
      dot.classList.add('active');
    });

    doc.addEventListener('mouseup', () => {
      if (!isDown) return;
      isDown = false;
      dot.classList.remove('active');

      // Snap horizontal carousel if user dragged horizontally > 40px
      if (hasDragged && scrollTargetX && Math.abs(totalDx) > 40) {
        const w = scrollTargetX.clientWidth || 390;
        scrollTargetX.scrollBy({
          left: totalDx < 0 ? w * 0.6 : -w * 0.6,
          behavior: 'smooth',
        });
      }

      if (hasDragged) {
        const blockClick = (ev: MouseEvent) => {
          ev.preventDefault();
          ev.stopPropagation();
        };
        doc.addEventListener('click', blockClick, { capture: true, once: true });
        setTimeout(() => {
          doc.removeEventListener('click', blockClick, { capture: true });
        }, 80);
      }
    });
  } catch {
    // Ignore cross-origin or transient load errors
  }
}

export default function DemoPage() {
  const [tableIdx, setTableIdx] = useState(0);
  const [cleanMode, setCleanMode] = useState(false);
  const [scale, setScale] = useState(1);
  const [latestWebsiteOrder, setLatestWebsiteOrder] = useState<{
    id: string;
    customerName: string;
    orderNumber: number;
  } | null>(null);
  const phoneIframeRef = useRef<HTMLIFrameElement>(null);
  const adminIframeRef = useRef<HTMLIFrameElement>(null);

  const currentTable = TABLE_SEQUENCE[tableIdx];

  // Fit both devices cleanly inside any viewport using one transform: scale()
  useEffect(() => {
    const updateScale = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nextScale = Math.min((vw - 64) / STAGE_WIDTH, (vh - 64) / STAGE_HEIGHT, 1);
      setScale(Math.max(0.35, Number(nextScale.toFixed(4))));
    };
    updateScale();
    window.addEventListener('resize', updateScale);
    return () => window.removeEventListener('resize', updateScale);
  }, []);

  // Lock page scrollbars while on /demo
  useEffect(() => {
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, []);

  const handleResetDemo = useCallback(() => {
    try {
      const phoneWin = phoneIframeRef.current?.contentWindow;
      if (phoneWin) {
        phoneWin.sessionStorage.clear();
        Object.keys(phoneWin.localStorage).forEach(k => {
          if (k.startsWith('gelafehaus-cart-')) {
            phoneWin.localStorage.removeItem(k);
          }
        });
      }
    } catch {
      // ignore
    }
    setTableIdx(prev => (prev + 1) % TABLE_SEQUENCE.length);
  }, []);

  // Track latest website order via Realtime so PhoneNotificationOverlay can listen to its notifications row
  useEffect(() => {
    const channel = supabase
      .channel('demo_latest_website_order')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'orders' },
        payload => {
          const row = payload.new as {
            id?: string;
            source?: string;
            customer_name?: string;
            order_number?: number;
          };
          if (row?.id && row.source === 'website' && row.customer_name && row.order_number) {
            setLatestWebsiteOrder({
              id: row.id,
              customerName: row.customer_name,
              orderNumber: row.order_number,
            });
          }
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Keyboard shortcuts: H toggles clean recording mode, R resets demo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') {
        setCleanMode(v => !v);
      } else if (e.key === 'r' || e.key === 'R') {
        handleResetDemo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleResetDemo]);

  return (
    <div
      className="fixed inset-0 overflow-hidden select-none flex items-center justify-center"
      style={{
        backgroundColor: '#0F0D0C',
        backgroundImage:
          'radial-gradient(circle at 50% 45%, rgba(228, 87, 46, 0.14) 0%, rgba(15, 13, 12, 0) 65%)',
      }}
    >
      {/* Top-right control (hidden in clean recording mode) */}
      {!cleanMode && (
        <div className="fixed top-5 right-6 z-50 flex items-center gap-3">
          <span className="text-xs text-white/45 font-medium">
            Press <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-white/80">H</kbd> to hide UI
          </span>
          <button
            type="button"
            onClick={handleResetDemo}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-semibold bg-white/10 hover:bg-white/18 text-white border border-white/15 transition-colors cursor-pointer"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            <span>Reset demo</span>
          </button>
        </div>
      )}

      {/* Single scaled stage */}
      <div
        className="flex items-center justify-center origin-center"
        style={{
          gap: `${DEVICE_GAP}px`,
          transform: `scale(${scale})`,
        }}
      >
        {/* ─── LEFT: iPad Landscape Mockup (1024×768 screen) ─── */}
        <div className="flex flex-col items-center gap-4">
          <div
            className="relative flex items-center justify-center"
            style={{
              padding: '24px',
              borderRadius: '40px',
              background: 'linear-gradient(145deg, #262321 0%, #141211 100%)',
              border: '2px solid rgba(255, 255, 255, 0.12)',
              boxShadow:
                '0 40px 90px rgba(0, 0, 0, 0.65), inset 0 1px 1px rgba(255, 255, 255, 0.12)',
            }}
          >
            {/* Camera dot */}
            <div
              style={{
                position: 'absolute',
                top: '10px',
                left: '50%',
                transform: 'translateX(-50%)',
                width: '8px',
                height: '8px',
                borderRadius: '9999px',
                background: '#09090B',
                border: '1px solid rgba(255,255,255,0.14)',
              }}
            />

            <div
              className="overflow-hidden bg-[#FAF7F2]"
              style={{
                width: `${IPAD_WIDTH}px`,
                height: `${IPAD_HEIGHT}px`,
                borderRadius: '20px',
              }}
            >
              <iframe
                ref={adminIframeRef}
                title="Admin Dashboard"
                src="/admin"
                width={IPAD_WIDTH}
                height={IPAD_HEIGHT}
                className="border-0 block"
                style={{ width: `${IPAD_WIDTH}px`, height: `${IPAD_HEIGHT}px` }}
              />
            </div>
          </div>

          {!cleanMode && (
            <span className="text-sm font-medium tracking-wide text-white/65">
              Admin Dashboard
            </span>
          )}
        </div>

        {/* ─── RIGHT: iPhone Portrait Mockup (390×844 screen) ─── */}
        <div className="flex flex-col items-center gap-4">
          <div
            className="relative flex items-center justify-center"
            style={{
              padding: '18px',
              borderRadius: '56px',
              background: 'linear-gradient(145deg, #282523 0%, #141211 100%)',
              border: '2px solid rgba(255, 255, 255, 0.14)',
              boxShadow:
                '0 40px 90px rgba(0, 0, 0, 0.65), inset 0 1px 1px rgba(255, 255, 255, 0.14)',
            }}
          >
            {/* Side buttons (left volume + right power) */}
            <div
              style={{
                position: 'absolute',
                left: '-5px',
                top: '150px',
                width: '4px',
                height: '46px',
                borderRadius: '3px 0 0 3px',
                background: '#2C2826',
              }}
            />
            <div
              style={{
                position: 'absolute',
                left: '-5px',
                top: '210px',
                width: '4px',
                height: '46px',
                borderRadius: '3px 0 0 3px',
                background: '#2C2826',
              }}
            />
            <div
              style={{
                position: 'absolute',
                right: '-5px',
                top: '175px',
                width: '4px',
                height: '72px',
                borderRadius: '0 3px 3px 0',
                background: '#2C2826',
              }}
            />

            {/* Screen container */}
            <div
              className="relative overflow-hidden bg-[#FAF7F2]"
              style={{
                width: `${IPHONE_WIDTH}px`,
                height: `${IPHONE_HEIGHT}px`,
                borderRadius: '40px',
              }}
            >
              {/* Dynamic Island pill */}
              <div
                style={{
                  position: 'absolute',
                  top: '10px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: '104px',
                  height: '26px',
                  borderRadius: '9999px',
                  background: '#0A0908',
                  zIndex: 40,
                  pointerEvents: 'none',
                }}
              />

              <iframe
                key={currentTable}
                ref={phoneIframeRef}
                title={`Customer (Table ${currentTable})`}
                src={`/?table=${currentTable}`}
                width={IPHONE_WIDTH}
                height={IPHONE_HEIGHT}
                onLoad={() => injectPhoneTouchBridge(phoneIframeRef.current)}
                className="border-0 block"
                style={{ width: `${IPHONE_WIDTH}px`, height: `${IPHONE_HEIGHT}px` }}
              />

              <PhoneNotificationOverlay
                activeOrderId={latestWebsiteOrder?.id ?? null}
                customerName={latestWebsiteOrder?.customerName ?? ''}
                orderNumber={latestWebsiteOrder?.orderNumber ?? null}
              />

              {/* Home indicator bar */}
              <div
                style={{
                  position: 'absolute',
                  bottom: '8px',
                  left: '50%',
                  transform: 'translateX(-50%)',
                  width: '128px',
                  height: '5px',
                  borderRadius: '9999px',
                  background: 'rgba(28, 25, 23, 0.28)',
                  zIndex: 40,
                  pointerEvents: 'none',
                }}
              />
            </div>
          </div>

          {!cleanMode && (
            <span className="text-sm font-medium tracking-wide text-white/65">
              Customer (Table {currentTable})
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
