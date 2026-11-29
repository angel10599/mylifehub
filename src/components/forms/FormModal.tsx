import { Trash, type LucideIcon } from "lucide-react";
import { useId, type FormEvent, type ReactNode } from "react";
import { Modal } from "../ui/Overlay";
import { useConfirm } from "../ui/Feedback";

/** Modal wrapper shared by every editor: title, form body, save / delete footer. */
export function FormModal({
  open,
  onClose,
  title,
  description,
  icon,
  accent,
  onSubmit,
  submitLabel,
  children,
  onDelete,
  deleteLabel = "Delete",
  deleteConfirm,
  wide,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  icon?: LucideIcon;
  accent?: string;
  onSubmit: () => boolean | void;
  submitLabel: string;
  children: ReactNode;
  onDelete?: () => void;
  deleteLabel?: string;
  deleteConfirm?: { title: string; body?: string };
  wide?: boolean;
}) {
  const formId = useId();
  const confirm = useConfirm();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    onSubmit();
  };
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      icon={icon}
      accent={accent}
      wide={wide}
      footer={
        <>
          {onDelete && (
            <button
              type="button"
              className="btn btn-danger mr-auto"
              onClick={async () => {
                const ok = deleteConfirm ? await confirm({ ...deleteConfirm, confirmLabel: deleteLabel }) : true;
                if (ok) onDelete();
              }}
            >
              <Trash size={16} /> {deleteLabel}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn btn-primary">
            {submitLabel}
          </button>
        </>
      }
    >
      <form id={formId} onSubmit={submit} noValidate className="grid gap-4 pt-1">
        {children}
      </form>
    </Modal>
  );
}
