import { Clapperboard } from "lucide-react";
export const Brand = () => (
  <div className="flex items-center gap-2.5 font-['Manrope',sans-serif] text-sm font-bold">
    <span className="grid size-8 place-items-center rounded-[10px] bg-gradient-to-br from-[#f17e57] to-[#c94d2e] text-white shadow-lg">
      <Clapperboard className="w-[17px]" />
    </span>
    <b>MovieChat</b>
  </div>
);
