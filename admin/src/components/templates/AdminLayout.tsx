import { useState, type ReactNode } from 'react';
import { AdminHeader, AdminSidebar } from '@/components/organisms';
import type { AdminPage } from '@/types';

export function AdminLayout({ page, onNavigate, onLogout, children }: {
  page: AdminPage;
  onNavigate: (page: AdminPage) => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);

  return (
    <div className={`admin-shell min-h-dvh ${collapsed ? 'sidebar-collapsed' : ''}`}>
      <AdminSidebar page={page} collapsed={collapsed} mobileOpen={mobileOpen} onNavigate={onNavigate} onCollapse={() => setCollapsed((value) => !value)} onClose={() => setMobileOpen(false)} onLogout={onLogout} />
      <div className="admin-main min-w-0">
        <AdminHeader page={page} onMenu={() => setMobileOpen(true)} />
        <main className="admin-content mx-auto min-w-0 p-4 md:p-6 xl:p-8" id="main-content">{children}</main>
      </div>
    </div>
  );
}
