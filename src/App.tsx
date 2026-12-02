import { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ToastProvider } from './components/ui/Toast';
import Skeleton from './components/ui/Skeleton';

// Customer Pages
const WelcomePage = lazy(() => import('./pages/customer/WelcomePage'));
const MenuPage = lazy(() => import('./pages/customer/MenuPage'));
const CheckoutPage = lazy(() => import('./pages/customer/CheckoutPage'));
const ConfirmationPage = lazy(() => import('./pages/customer/ConfirmationPage'));

// Admin Pages
const AdminLayout = lazy(() => import('./components/admin/AdminLayout'));
const AdminAuthGuard = lazy(() => import('./components/admin/AdminAuthGuard'));
const AdminLoginPage = lazy(() => import('./pages/admin/AdminLoginPage'));
const OrdersPage = lazy(() => import('./pages/admin/OrdersPage'));
const MenuManagerPage = lazy(() => import('./pages/admin/MenuManagerPage'));
const OffersPage = lazy(() => import('./pages/admin/OffersPage'));
const TodayPage = lazy(() => import('./pages/admin/TodayPage'));
const InsightsPage = lazy(() => import('./pages/admin/InsightsPage'));
const SettingsPage = lazy(() => import('./pages/admin/SettingsPage'));
const DemoPage = lazy(() => import('./pages/demo/DemoPage'));

const IS_DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

function PageFallback() {
  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm space-y-4">
        <Skeleton className="h-12 w-12 rounded-full mx-auto" />
        <Skeleton className="h-6 w-48 mx-auto" />
        <Skeleton className="h-24 w-full rounded-[var(--radius-card)]" />
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <BrowserRouter>
        <Suspense fallback={<PageFallback />}>
          <Routes>
            {/* Customer routes */}
            <Route path="/" element={<WelcomePage />} />
            <Route path="/welcome" element={<WelcomePage />} />
            <Route path="/menu" element={<MenuPage />} />
            <Route path="/checkout" element={<CheckoutPage />} />
            <Route path="/confirmation" element={<ConfirmationPage />} />

            {/* Admin Authentication */}
            <Route path="/admin/login" element={<AdminLoginPage />} />

            {/* Admin Management routes */}
            <Route
              path="/admin"
              element={
                <AdminAuthGuard>
                  <AdminLayout />
                </AdminAuthGuard>
              }
            >
              <Route index element={<OrdersPage />} />
              <Route path="menu" element={<MenuManagerPage />} />
              <Route path="offers" element={<OffersPage />} />
              <Route path="today" element={<TodayPage />} />
              <Route path="insights" element={<InsightsPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>

            {/* Demo recording stage (only enabled when VITE_DEMO_MODE=true) */}
            <Route
              path="/demo"
              element={
                IS_DEMO_MODE ? (
                  <DemoPage />
                ) : (
                  <div className="min-h-screen bg-background flex items-center justify-center p-6 text-center">
                    <div>
                      <h1 className="font-heading font-bold text-3xl text-ink">404</h1>
                      <p className="text-sm text-muted mt-2">Page not found.</p>
                    </div>
                  </div>
                )
              }
            />

            {/* Fallback */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </ToastProvider>
  );
}
