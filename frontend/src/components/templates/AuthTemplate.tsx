import type { ReactNode } from "react";
import { Film } from "lucide-react";
import { Brand } from "@/components/molecules";
export const AuthTemplate = ({ children }: { children: ReactNode }) => (
  <main className="grid h-dvh grid-cols-[1.15fr_.85fr] overflow-hidden max-[760px]:grid-cols-1">
    <section className="relative overflow-hidden bg-[linear-gradient(135deg,#0c0f14,#19131b)] p-[8vh_8vw] max-[760px]:hidden">
      <Brand />
      <h1 className="relative z-[2] mt-[19vh] mb-6 font-['Manrope',sans-serif] text-[clamp(43px,5.8vw,80px)] leading-[1.04] font-bold tracking-[-.055em]">
        Every great movie
        <br />
        starts with a question.
      </h1>
      <p className="max-w-[480px] leading-relaxed text-[#9299a6]">
        Explore cinema with grounded answers, thoughtful recommendations, and
        richer context.
      </p>
      <div className="absolute -right-[220px] -bottom-60 grid size-[560px] place-items-center rounded-full border border-[#e66d4b25] text-[#f07850] after:absolute after:inset-[150px] after:rounded-full after:border after:border-[#a493ee20] before:absolute before:inset-[70px] before:rounded-full before:border before:border-[#a493ee20]">
        <Film className="w-[76px] drop-shadow-xl" />
      </div>
    </section>
    <section className="grid place-items-center bg-[#0a0c10] p-8 max-[760px]:p-5 [&>form]:grid [&>form]:w-[min(370px,100%)] [&>form]:gap-4">
      {children}
    </section>
  </main>
);
