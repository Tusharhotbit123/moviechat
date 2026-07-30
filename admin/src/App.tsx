import { lazy, Suspense, useEffect, useState } from 'react';
import { api } from '@/api';
import { Skeleton } from '@/components/atoms';
import { AdminLayout } from '@/components/templates';
import { LoginPage } from '@/pages/LoginPage';
import { OverviewPage } from '@/pages/OverviewPage';
import type { AdminPage } from '@/types';

const IngestionPage = lazy(() =>
  import('@/pages/IngestionPage').then((module) => ({ default: module.IngestionPage })),
);
const HistoryPage = lazy(() =>
  import('@/pages/HistoryPage').then((module) => ({ default: module.HistoryPage })),
);
const CachePage = lazy(() =>
  import('@/pages/CachePage').then((module) => ({ default: module.CachePage })),
);
const DocumentsPage = lazy(() =>
  import('@/pages/DocumentsPage').then((module) => ({ default: module.DocumentsPage })),
);
const KnowledgeBaseMigrationPage = lazy(() =>
  import('@/pages/KnowledgeBaseMigrationPage').then((module) => ({
    default: module.KnowledgeBaseMigrationPage,
  })),
);
const MoviesPage = lazy(() =>
  import('@/pages/MoviesPage').then((module) => ({ default: module.MoviesPage })),
);
const ChatPage = lazy(() =>
  import('@/pages/ChatPage').then((module) => ({ default: module.ChatPage })),
);

const pageFromPath = (path: string): AdminPage => {
  if (path.startsWith('/movies')) return 'movies';
  if (path.startsWith('/chat')) return 'chat';
  if (path.startsWith('/ingestion')) return 'ingestion';
  if (path.startsWith('/history')) return 'history';
  if (path.startsWith('/cache')) return 'cache';
  if (path.startsWith('/documents')) return 'documents';
  if (path.startsWith('/migration')) return 'migration';

  return 'overview';
};

export function App() {
  const [authenticated, setAuthenticated] = useState(api.isAuthenticated());
  const [page, setPageState] = useState<AdminPage>(() =>
    pageFromPath(window.location.pathname),
  );
  useEffect(() => {
    const update = () => setPageState(pageFromPath(window.location.pathname));
    const expire = () => setAuthenticated(false);
    window.addEventListener('popstate', update);
    window.addEventListener(api.authExpiredEvent, expire);

    return () => {
      window.removeEventListener('popstate', update);
      window.removeEventListener(api.authExpiredEvent, expire);
    };
  }, []);
  const navigate = (next: AdminPage) => {
    setPageState(next);
    const path = next === 'overview' ? '/' : `/${next}`;
    if (window.location.pathname !== path) window.history.pushState({}, '', path);
  };
  if (!authenticated) return <LoginPage onLogin={() => setAuthenticated(true)} />;

  return (
    <AdminLayout
      page={page}
      onNavigate={navigate}
      onLogout={() => {
        void api.logout().finally(() => setAuthenticated(false));
      }}
    >
      <Suspense fallback={<Skeleton lines={7} />}>
        {page === 'overview' && <OverviewPage navigate={navigate} />}
        {page === 'ingestion' && <IngestionPage />}
        {page === 'history' && <HistoryPage />}
        {page === 'cache' && <CachePage />}
        {page === 'documents' && <DocumentsPage />}
        {page === 'migration' && <KnowledgeBaseMigrationPage />}
        {page === 'movies' && <MoviesPage />}
        {page === 'chat' && <ChatPage />}
      </Suspense>
    </AdminLayout>
  );
}
