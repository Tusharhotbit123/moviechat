import { Menu, Search } from 'lucide-react';
import { IconButton } from '@/components/atoms';
import type { AdminPage } from '@/types';
import { pageLabels } from '@/types';

export function AdminHeader({ page, onMenu }: { page: AdminPage; onMenu: () => void }) {
  return (
    <header className="admin-header sticky top-0 z-20 flex h-16 items-center justify-between gap-4 border-b border-[#1d222c] bg-admin-base/90 px-4 backdrop-blur-xl md:px-6 xl:h-18 xl:px-8">
      <div className="admin-header__title flex min-w-0 items-center gap-3">
        <IconButton className="menu-control" onClick={onMenu} aria-label="Open navigation"><Menu /></IconButton>
        <div>
          <nav aria-label="Breadcrumb"><span>MovieChat</span><i>/</i><b>{pageLabels[page]}</b></nav>
          <h1>{pageLabels[page]}</h1>
        </div>
      </div>
      <div className="admin-header__tools">
        <button className="command-search" aria-label="Search admin"><Search /><span>Search</span><kbd>⌘ K</kbd></button>
        <span className="avatar" aria-label="Admin account">AD</span>
      </div>
    </header>
  );
}
