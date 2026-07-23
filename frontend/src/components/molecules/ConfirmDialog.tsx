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
    <section className="w-[min(390px,calc(100vw-32px))]">
      <h2 className="mt-0 mb-2 font-['Manrope',sans-serif] text-lg font-bold">
        {title}
      </h2>
      <p className="mb-5 text-xs leading-relaxed text-[#9299a6]">
        {description}
      </p>
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={onCancel} disabled={busy}>
          Cancel
        </Button>
        <Button
          variant="primary"
          className="bg-none bg-[#b84635] hover:bg-[#c9513d]"
          onClick={onConfirm}
          disabled={busy}
        >
          {busy ? "Deleting…" : "Delete"}
        </Button>
      </div>
    </section>
  </Modal>
);
