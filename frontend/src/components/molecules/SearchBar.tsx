import { Search } from "lucide-react";
import { Input } from "@/components/atoms";
export const SearchBar = ({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) => (
  <label className="flex items-center gap-2 rounded-lg border border-[#303642] bg-[#11141a] px-3">
    <Search className="w-4 text-[#777f8e]" />
    <Input
      type="search"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      placeholder="Search"
      className="border-0 bg-transparent"
    />
  </label>
);
