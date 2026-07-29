import { Search, X } from 'lucide-react';
import { IconButton, Input } from '@/components/atoms';

export function SearchField({
  value,
  onChange,
  placeholder = 'Search…',
  label = 'Search',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
}) {
  return (
    <label className="search-field relative flex w-full max-w-sm items-center text-admin-muted">
      <span className="sr-only">{label}</span>
      <Search className="absolute left-3 z-1" aria-hidden />
      <Input className="pr-9 pl-9" value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} />
      {value && (
        <IconButton className="absolute right-0.5 size-8 border-0 bg-transparent" type="button" aria-label="Clear search" onClick={() => onChange('')}>
          <X />
        </IconButton>
      )}
    </label>
  );
}
