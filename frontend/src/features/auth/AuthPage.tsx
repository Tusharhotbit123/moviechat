import { AuthTemplate } from "@/components/templates/AuthTemplate";
import { AuthForm } from "./components/AuthForm";
export const AuthPage = ({ onDone }: { onDone: () => void }) => (
  <AuthTemplate>
    <AuthForm onDone={onDone} />
  </AuthTemplate>
);
