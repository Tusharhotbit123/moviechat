import type { HTMLAttributes } from "react";
export const Heading = (props: HTMLAttributes<HTMLHeadingElement>) => (
  <h1 className="ui-heading" {...props} />
);
export const Text = (props: HTMLAttributes<HTMLParagraphElement>) => (
  <p className="ui-text" {...props} />
);
