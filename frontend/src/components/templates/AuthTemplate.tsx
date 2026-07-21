import type { ReactNode } from "react";
import { Film } from "lucide-react";
import { Brand } from "@/components/molecules";
export const AuthTemplate = ({ children }: { children: ReactNode }) => (
  <main className="auth-page">
    <section className="auth-copy">
      <Brand />
      <h1>
        Every great movie
        <br />
        starts with a question.
      </h1>
      <p>
        Explore cinema with grounded answers, thoughtful recommendations, and
        richer context.
      </p>
      <div className="auth-orbit">
        <Film />
      </div>
    </section>
    <section className="auth-panel">{children}</section>
  </main>
);
