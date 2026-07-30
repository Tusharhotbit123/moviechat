import {
  CircleGauge,
  Compass,
  Database,
  HardDrive,
  History,
  LogOut,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  UploadCloud,
  X,
} from 'lucide-react';
import { IconButton } from '@/components/atoms';
import { Brand } from '@/components/molecules';
import type { AdminPage } from '@/types';
import { pageLabels } from '@/types';
import { cx } from '@/utils';

const navigation = [
  ['overview', CircleGauge],
  ['ingestion', UploadCloud],
  ['history', History],
  ['cache', HardDrive],
  ['documents', Database],
  ['migration', RefreshCw],
  ['movies', Compass],
  ['chat', MessageCircle],
] as const;

export function AdminSidebar({
  page,
  collapsed,
  mobileOpen,
  onNavigate,
  onCollapse,
  onClose,
  onLogout,
}: {
  page: AdminPage;
  collapsed: boolean;
  mobileOpen: boolean;
  onNavigate: (page: AdminPage) => void;
  onCollapse: () => void;
  onClose: () => void;
  onLogout: () => void;
}) {
  return (
    <>
      <aside
        className={cx(
          'admin-sidebar',
          collapsed && 'is-collapsed',
          mobileOpen && 'is-open',
        )}
        aria-label="Admin navigation"
      >
        <div className="admin-sidebar__brand">
          <Brand compact={collapsed} />
          <IconButton
            className="admin-sidebar__mobile-close"
            onClick={onClose}
            aria-label="Close navigation"
          >
            <X />
          </IconButton>
        </div>
        <nav className="admin-nav">
          <span className="admin-nav__label">{collapsed ? '•••' : 'Workspace'}</span>
          {navigation.map(([key, Icon]) => (
            <button
              key={key}
              className={cx('admin-nav__item', page === key && 'is-active')}
              aria-current={page === key ? 'page' : undefined}
              title={collapsed ? pageLabels[key] : undefined}
              onClick={() => {
                onNavigate(key);
                onClose();
              }}
            >
              <Icon aria-hidden />
              <span>{pageLabels[key]}</span>
            </button>
          ))}
        </nav>
        <div className="admin-sidebar__footer">
          {!collapsed && (
            <div className="health">
              <i />
              <div>
                <b>Systems operational</b>
                <span>Redis and workers connected</span>
              </div>
            </div>
          )}
          <button className="admin-nav__item" onClick={onLogout}>
            <LogOut />
            <span>Sign out</span>
          </button>
          <button className="admin-nav__item collapse-control" onClick={onCollapse}>
            {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
            <span>Collapse sidebar</span>
          </button>
        </div>
      </aside>
      {mobileOpen && (
        <button
          className="sidebar-scrim"
          aria-label="Close navigation"
          onClick={onClose}
        />
      )}
    </>
  );
}
