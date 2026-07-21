import { useState } from "react";
import { authApi } from "@/api";
import { AppLayout } from "@/components/layout";
import { AuthPage, ChatPage } from "@/pages";

export function App() {
  const [authenticated, setAuthenticated] = useState(authApi.authenticated());
  if (!authenticated) return <AuthPage onDone={() => setAuthenticated(true)} />;
  return (
    <AppLayout
      onLogout={() => {
        authApi.logout();
        setAuthenticated(false);
      }}
    >
      <ChatPage />
    </AppLayout>
  );
}
