import { Clapperboard } from 'lucide-react';

export function Brand({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <span className="brand__mark"><Clapperboard aria-hidden /></span>
      {!compact && <span>MovieChat <b>Studio</b></span>}
    </div>
  );
}
