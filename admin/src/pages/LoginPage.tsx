import { useState } from 'react';
import { ArrowRight, TriangleAlert } from 'lucide-react';
import { api } from '@/api';
import { Button, Input } from '@/components/atoms';
import { Brand, Card } from '@/components/molecules';

export function LoginPage({ onLogin }: { onLogin: () => void }) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.login(email, password);
      onLogin();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Unable to sign in');
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="login-page">
      <Card className="login-card">
        <Brand />
        <div className="login-card__copy"><span className="overline">ADMIN CONSOLE</span><h1>Welcome back</h1><p>Manage the knowledge pipeline behind every great movie conversation.</p></div>
        <form className="form-stack" onSubmit={submit}>
          <label className="field"><span>Email address</span><Input type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="admin@moviechat.ai" required /></label>
          <label className="field"><span>Password</span><Input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" required /></label>
          {error && <div className="alert alert--danger" role="alert"><TriangleAlert />{error}</div>}
          <Button variant="primary" loading={loading} icon={<ArrowRight />} type="submit">Sign in to Studio</Button>
        </form>
      </Card>
    </main>
  );
}
