import type { ReactNode } from "react";
export const Modal = ({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) =>
  open ? (
    <div
      className="fixed inset-0 z-50 grid place-items-center"
      role="dialog"
      aria-modal="true"
    >
      <button
        className="absolute inset-0 cursor-pointer border-0 bg-black/70"
        aria-label="Close"
        onClick={onClose}
      />
      <div className="relative z-10 rounded-xl bg-[#12151b] p-5">
        {children}
      </div>
    </div>
  ) : null;
