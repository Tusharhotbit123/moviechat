import { Button, Input } from "@/components/atoms";
import { useAuthForm } from "../hooks/useAuthForm";
export const AuthForm = ({ onDone }: { onDone: () => void }) => {
  const form = useAuthForm(onDone);
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit();
      }}
    >
      <span className="eyebrow">
        {form.registering ? "CREATE YOUR ACCOUNT" : "WELCOME BACK"}
      </span>
      <h2>{form.registering ? "Start chatting" : "Sign in to MovieChat"}</h2>
      {form.registering && (
        <label>
          Name
          <Input
            value={form.name}
            onChange={(event) => form.setName(event.target.value)}
            autoComplete="name"
            required
          />
        </label>
      )}
      <label>
        Email
        <Input
          type="email"
          value={form.email}
          onChange={(event) => form.setEmail(event.target.value)}
          autoComplete="email"
          required
        />
      </label>
      <label>
        Password
        <Input
          type="password"
          value={form.password}
          onChange={(event) => form.setPassword(event.target.value)}
          autoComplete={form.registering ? "new-password" : "current-password"}
          minLength={form.registering ? 12 : 1}
          required
        />
      </label>
      {form.registering && <small>Use at least 12 characters.</small>}
      {form.error && (
        <p className="error" role="alert">
          {form.error}
        </p>
      )}
      <Button variant="primary" disabled={form.busy}>
        {form.busy
          ? "Please wait…"
          : form.registering
            ? "Create account"
            : "Sign in"}
      </Button>
      <Button
        variant="ghost"
        type="button"
        onClick={() => form.setRegistering(!form.registering)}
      >
        {form.registering
          ? "Already have an account? Sign in"
          : "New here? Create an account"}
      </Button>
    </form>
  );
};
