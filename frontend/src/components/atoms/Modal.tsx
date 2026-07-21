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
    <div className="modal" role="dialog" aria-modal="true">
      <button className="modal-backdrop" aria-label="Close" onClick={onClose} />
      <div className="modal-content">{children}</div>
    </div>
  ) : null;
