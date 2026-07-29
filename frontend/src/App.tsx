import { useEffect, useState } from "react";
import { AUTH_EXPIRED_EVENT, authApi } from "@/api";
import { AppLayout } from "@/components/layout";
import { AuthPage, ChatPage } from "@/pages";

export function App() {
  const [authenticated, setAuthenticated] = useState(authApi.authenticated());
  useEffect(() => {
    const sessionExpired = () => setAuthenticated(false);
    window.addEventListener(AUTH_EXPIRED_EVENT, sessionExpired);

    return () => window.removeEventListener(AUTH_EXPIRED_EVENT, sessionExpired);
  }, []);
  if (!authenticated) return <AuthPage onDone={() => setAuthenticated(true)} />;
  return (
    <AppLayout
      onLogout={() => {
        void authApi.logout();
        setAuthenticated(false);
      }}
    >
      <ChatPage />
    </AppLayout>
  );
}
