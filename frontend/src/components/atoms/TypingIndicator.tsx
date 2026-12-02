/** Shown while an answer is being fetched. */
export const TypingIndicator = () => (
  <span
    role="status"
    aria-label="MovieChat is thinking"
    className="inline-flex items-center gap-1.5 py-2"
  >
    {[0, 150, 300].map((delay) => (
      <span
        key={delay}
        className="size-1.5 animate-pulse rounded-pill bg-ink-faint"
        style={{ animationDelay: `${delay}ms` }}
      />
    ))}
  </span>
);
