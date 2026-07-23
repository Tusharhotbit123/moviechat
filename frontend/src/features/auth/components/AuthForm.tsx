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
      <span className="block text-[8px] font-bold tracking-[.14em] text-[#5e6674]">
        {form.registering ? "CREATE YOUR ACCOUNT" : "WELCOME BACK"}
      </span>
      <h2 className="mt-1 mb-5 font-['Manrope',sans-serif] text-[27px] font-bold">
        {form.registering ? "Start chatting" : "Sign in to MovieChat"}
      </h2>
      {form.registering && (
        <label className="grid gap-2 text-[10px] font-semibold text-[#a0a7b4]">
          Name
          <Input
            value={form.name}
            onChange={(event) => form.setName(event.target.value)}
            autoComplete="name"
            required
          />
        </label>
      )}
      <label className="grid gap-2 text-[10px] font-semibold text-[#a0a7b4]">
        Email
        <Input
          type="email"
          value={form.email}
          onChange={(event) => form.setEmail(event.target.value)}
          autoComplete="email"
          required
        />
      </label>
      <label className="grid gap-2 text-[10px] font-semibold text-[#a0a7b4]">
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
      {form.registering && (
        <small className="text-[9px] text-[#626a78]">
          Use at least 12 characters.
        </small>
      )}
      {form.error && (
        <p
          className="rounded-lg border border-[#4b2926] bg-[#281717] p-2 text-[10px] text-[#ed8c7d]"
          role="alert"
        >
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
