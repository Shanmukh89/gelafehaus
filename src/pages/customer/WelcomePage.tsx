import { useEffect, useState } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { ArrowRight, AlertCircle, Loader2 } from 'lucide-react';
import { validateTable } from '../../lib/api';
import { useCartStore } from '../../lib/cart-store';
import { padTableNumber } from '../../lib/utils';
import { CAFE_CONFIG } from '../../config/cafe';
import Button from '../../components/ui/Button';
import OfflineBanner from '../../components/ui/OfflineBanner';

export default function WelcomePage() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const setTable = useCartStore(s => s.setTable);
  const startWebsiteOrder = useCartStore(s => s.startWebsiteOrder);

  const rawTableParam = searchParams.get('table');
  const [isValidating, setIsValidating] = useState(Boolean(rawTableParam));
  const [validatedTable, setValidatedTable] = useState<string | null>(null);
  const [isInvalidTable, setIsInvalidTable] = useState(false);

  useEffect(() => {
    if (!rawTableParam) {
      Promise.resolve().then(() => {
        setIsValidating(false);
        setValidatedTable(null);
        setIsInvalidTable(false);
      });
      return;
    }

    let isMounted = true;
    async function checkTable(table: string) {
      try {
        const result = await validateTable(table);
        if (!isMounted) return;
        if (result.valid) {
          setValidatedTable(result.tableNumber);
          setIsInvalidTable(false);
        } else {
          setValidatedTable(null);
          setIsInvalidTable(true);
        }
      } catch {
        if (!isMounted) return;
        setValidatedTable(null);
        setIsInvalidTable(true);
      } finally {
        if (isMounted) setIsValidating(false);
      }
    }

    checkTable(rawTableParam);
    return () => {
      isMounted = false;
    };
  }, [rawTableParam]);

  function handleBrowseMenu() {
    if (!validatedTable) return;
    setTable(validatedTable);
    navigate('/menu');
  }

  function handleOrderOnline() {
    startWebsiteOrder();
    navigate('/menu');
  }

  // ─── 1. Validating State ───
  if (isValidating) {
    return (
      <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6 max-w-md mx-auto">
        <OfflineBanner />
        <Loader2 className="h-8 w-8 text-primary animate-spin mb-4" />
        <p className="text-sm font-medium text-muted">Checking table code…</p>
      </div>
    );
  }

  // ─── 2. Invalid or Inactive Table State ───
  if (isInvalidTable) {
    return (
      <div className="min-h-screen bg-background flex flex-col justify-between p-6 max-w-md mx-auto">
        <OfflineBanner />
        <div /> {/* Spacer for vertical centering */}
        <div className="text-center flex flex-col items-center welcome-entrance">
          <h1 className="font-heading font-bold text-4xl sm:text-5xl text-ink tracking-tight mb-8">
            {CAFE_CONFIG.name}
          </h1>
          <div className="h-16 w-16 rounded-full bg-danger/10 text-danger flex items-center justify-center mb-4">
            <AlertCircle className="h-8 w-8" />
          </div>
          <h2 className="font-heading font-semibold text-lg text-ink mb-2">
            Invalid Table Code
          </h2>
          <p className="text-muted text-sm max-w-xs leading-relaxed">
            This table code isn't valid. Please ask staff for help.
          </p>
        </div>
        <div className="pb-4" /> {/* No Browse button */}
      </div>
    );
  }

  // ─── 3. Public Homepage (Opened / without ?table=) ───
  if (!rawTableParam || !validatedTable) {
    return (
      <div className="min-h-screen bg-background flex flex-col justify-center items-center p-6 max-w-md mx-auto">
        <OfflineBanner />
        <div className="w-full text-center flex flex-col items-center welcome-entrance">
          <h1 className="font-heading font-bold text-4xl sm:text-5xl text-ink tracking-tight">
            {CAFE_CONFIG.name}
          </h1>
          <p className="mt-3 text-muted text-base sm:text-lg font-medium">
            {CAFE_CONFIG.tagline}
          </p>

          <div className="w-full pt-6">
            <Button
              variant="primary"
              size="lg"
              className="w-full min-h-[52px] text-base font-semibold shadow-[var(--shadow-sm)] flex items-center justify-center gap-2 cursor-pointer"
              onClick={handleOrderOnline}
            >
              <span>Order online</span>
              <ArrowRight className="h-5 w-5" />
            </Button>
          </div>

          <p className="mt-4 text-xs text-muted">
            Pickup at counter or book a Rapido driver once ready.
          </p>
        </div>
      </div>
    );
  }

  // ─── 4. Valid Table Welcome Layout ───
  return (
    <div className="min-h-screen bg-background flex flex-col justify-center items-center p-6 max-w-md mx-auto">
      <OfflineBanner />

      <div className="w-full text-center flex flex-col items-center welcome-entrance">
        {/* Large brand wordmark */}
        <h1 className="font-heading font-bold text-4xl sm:text-5xl text-ink tracking-tight">
          {CAFE_CONFIG.name}
        </h1>

        {/* Scanned Table Pill */}
        <div className="mt-4">
          <span className="inline-flex items-center px-4 py-1.5 text-sm font-semibold bg-surface border border-border rounded-[var(--radius-chip)] text-ink tabular-nums shadow-[var(--shadow-sm)]">
            Table {padTableNumber(validatedTable)}
          </span>
        </div>

        {/* Short tagline */}
        <p className="mt-3 text-muted text-base sm:text-lg font-medium">
          {CAFE_CONFIG.tagline}
        </p>

        {/* Primary full-width button directly under in the same vertically centered group */}
        <div className="w-full pt-6">
          <Button
            variant="primary"
            size="lg"
            className="w-full min-h-[52px] text-base font-semibold shadow-[var(--shadow-sm)] flex items-center justify-center gap-2 cursor-pointer"
            onClick={handleBrowseMenu}
          >
            <span>Browse Menu</span>
            <ArrowRight className="h-5 w-5" />
          </Button>
        </div>
      </div>
    </div>
  );
}
