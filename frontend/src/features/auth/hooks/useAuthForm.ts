import { useState } from "react";
import { authApi } from "@/api";
export function useAuthForm(onDone: () => void) {
  const [registering, setRegistering] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true);
    setError("");
    try {
      if (registering) await authApi.register(name, email, password);
      else await authApi.login(email, password);
      onDone();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not continue");
    } finally {
      setBusy(false);
    }
  };
  return {
    registering,
    setRegistering,
    name,
    setName,
    email,
    setEmail,
    password,
    setPassword,
    error,
    busy,
    submit,
  };
}
