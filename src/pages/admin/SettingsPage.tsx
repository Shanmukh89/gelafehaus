import { useEffect, useState } from 'react';
import { getAppSettings, updateAppSettings } from '../../lib/api';
import type { AppSettings } from '../../lib/types';
import Button from '../../components/ui/Button';
import Input from '../../components/ui/Input';
import Switch from '../../components/ui/Switch';
import Skeleton from '../../components/ui/Skeleton';
import { useToast } from '../../components/ui/useToast';
import { MapPin, Link2, ShieldCheck, Save } from 'lucide-react';

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const { toast } = useToast();

  useEffect(() => {
    let ignore = false;
    getAppSettings()
      .then(data => {
        if (!ignore) setSettings(data);
      })
      .catch(() => {
        if (!ignore) toast('Failed to load settings', 'error');
      })
      .finally(() => {
        if (!ignore) setLoading(false);
      });
    return () => {
      ignore = true;
    };
  }, [toast]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (!settings) return;
    setSaving(true);
    try {
      const updated = await updateAppSettings(settings);
      setSettings(updated);
      toast('Settings saved', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Failed to save settings', 'error');
    } finally {
      setSaving(false);
    }
  }

  if (loading || !settings) {
    return (
      <div className="space-y-4 max-w-2xl">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-48 w-full rounded-[var(--radius-card)]" />
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-2xl">
      <div>
        <h1 className="text-2xl font-heading font-bold text-ink">Settings</h1>
        <p className="text-sm text-muted mt-0.5">
          Website ordering rules and pickup location for WhatsApp notifications
        </p>
      </div>

      <form
        onSubmit={handleSave}
        className="bg-surface rounded-[var(--radius-card)] p-6 border border-border shadow-[var(--shadow-sm)] space-y-5"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-border">
          <div className="flex items-start gap-3">
            <div className="h-9 w-9 rounded-[var(--radius-input)] bg-primary/10 text-primary flex items-center justify-center shrink-0">
              <ShieldCheck className="h-4 w-4" />
            </div>
            <div>
              <p className="text-sm font-semibold text-ink">Require Online Payment Up Front</p>
              <p className="text-xs text-muted mt-0.5">
                Website orders pay via UPI before placing, and admin confirms payment before preparing.
              </p>
            </div>
          </div>
          <Switch
            checked={settings.onlinePaymentRequired}
            onChange={checked =>
              setSettings(prev => (prev ? { ...prev, onlinePaymentRequired: checked } : prev))
            }
            aria-label="Require online payment up front"
          />
        </div>

        <div>
          <label className="text-sm font-medium text-ink flex items-center gap-1.5 mb-1.5">
            <MapPin className="h-3.5 w-3.5 text-muted" />
            <span>Restaurant Pickup Address</span>
          </label>
          <Input
            value={settings.restaurantAddress}
            onChange={e =>
              setSettings(prev => (prev ? { ...prev, restaurantAddress: e.target.value } : prev))
            }
            placeholder="Street address for Rapido pickup"
            required
          />
        </div>

        <div>
          <label className="text-sm font-medium text-ink flex items-center gap-1.5 mb-1.5">
            <Link2 className="h-3.5 w-3.5 text-muted" />
            <span>Google Maps Link</span>
          </label>
          <Input
            type="url"
            value={settings.restaurantMapsLink}
            onChange={e =>
              setSettings(prev => (prev ? { ...prev, restaurantMapsLink: e.target.value } : prev))
            }
            placeholder="https://maps.google.com/?q=..."
            required
          />
        </div>

        <div className="pt-2 flex justify-end">
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            icon={<Save className="h-4 w-4" />}
          >
            Save Settings
          </Button>
        </div>
      </form>
    </div>
  );
}
