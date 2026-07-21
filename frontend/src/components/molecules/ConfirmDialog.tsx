import { Button, Modal } from "@/components/atoms";

export const ConfirmDialog = ({
  open,
  title,
  description,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  busy?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) => (
  <Modal open={open} onClose={onCancel}>
    <section className="confirm-dialog">
      <h2>{title}</h2>
      <p>{description}</p>
      <div>
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="danger-button"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </section>
  </Modal>
);
