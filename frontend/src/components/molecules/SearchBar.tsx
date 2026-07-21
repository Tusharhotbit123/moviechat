import { Search } from "lucide-react";
import { Input } from "@/components/atoms";
export const SearchBar = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) => (
  <label className="search-bar">
    <Search />
    <Input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search"
    />
  </label>
);
