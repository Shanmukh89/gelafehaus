// ─── Per-Cafe Brand & Feature Configuration ───
// To reskin this app for a new cafe (Option 1):
// 1. Update the values in `CAFE_CONFIG` below.
// 2. Update the `@theme` design tokens (colors, fonts, radii) in `src/index.css`.
// 3. Update `<title>`, `<meta name="description">`, and Google Fonts in `index.html`.
// 4. Re-run `npx tsx scripts/generate-qr.ts` for the cafe's domain.

export const CAFE_CONFIG = {
  name: 'Gelafehaus',
  shortMark: 'G',
  tagline: 'Fresh burgers, made to order.',
  qrTagline: 'Gourmet Burgers & Shakes',
  adminSubtitle: 'Kitchen & Admin',
  adminLoginSubtitle: 'Sign in to manage kitchen orders and menu',
  defaultAdminEmail: 'manager@gelafehaus.com',
  adminEmailPlaceholder: 'admin@gelafehaus.com',
  defaultProdDomain: 'order.gelafehaus.com',
} as const;
