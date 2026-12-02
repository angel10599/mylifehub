import { Trash, TriangleAlert, type LucideIcon } from "lucide-react";
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { registerUnsavedChanges } from "../../lib/unsavedChanges";
import { Modal } from "../ui/Overlay";
import { useConfirm } from "../ui/Feedback";

/**
 * A fingerprint of everything the user can change in a form: field values, checkboxes, the state
 * of toggle-style buttons (pressed / checked / selected), image previews and the number of rows
 * (e.g. milestones added or removed). Two equal fingerprints mean nothing was changed.
 */
function formFingerprint(form: HTMLFormElement | null): string {
  if (!form) return "";
  const parts: string[] = [];
  form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input, textarea, select").forEach((el) => {
    if (el instanceof HTMLInputElement && (el.type === "checkbox" || el.type === "radio")) parts.push(el.checked ? "1" : "0");
    else if (!(el instanceof HTMLInputElement && el.type === "file")) parts.push(el.value);
  });
  form.querySelectorAll("[aria-pressed], [aria-checked], [aria-selected], [data-state]").forEach((el) => {
    parts.push(`${el.getAttribute("aria-pressed")}|${el.getAttribute("aria-checked")}|${el.getAttribute("aria-selected")}|${el.getAttribute("data-state")}`);
  });
  form.querySelectorAll("img").forEach((img) => parts.push(img.getAttribute("src") ?? ""));
  parts.push(String(form.querySelectorAll("input, textarea, select, img").length));
  return parts.join("\u0000");
}

/**
 * Modal wrapper shared by every editor: title, form body, save / delete footer.
 * - Delete asks first (deleteConfirm) and runs once.
 * - Closing with Cancel, the close button, Escape or the backdrop after changing something asks
 *   whether to discard the changes. Saving or deleting closes without asking.
 */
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
  onSubmit: () => boolean | void | Promise<boolean | void>;
  submitLabel: string;
  children: ReactNode;
  onDelete?: () => void;
  deleteLabel?: string;
  /** The delete question; its button reads `deleteConfirm.confirmLabel ?? deleteLabel`. */
  deleteConfirm?: { title: string; body?: string; confirmLabel?: string };
  wide?: boolean;
}) {
  const formId = useId();
  const confirm = useConfirm();
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  /** The form as it was right before the user's first interaction (null until then). */
  const baseline = useRef<string | null>(null);
  const asking = useRef(false);

  useEffect(() => {
    if (open) {
      baseline.current = null;
      setDeleting(false);
    }
  }, [open]);

  // Taken just before the first interaction (capture phase, before any handler runs), so values
  // an editor fills in after opening (e.g. a loaded image) don't count as the user's changes.
  const takeBaseline = () => {
    if (baseline.current === null) baseline.current = formFingerprint(formRef.current);
  };
  const hasUnsavedChanges = () => baseline.current !== null && baseline.current !== formFingerprint(formRef.current);
  // App-wide actions (e.g. "Reload MyLifeHub" after an update) ask before discarding these edits.
  // (It only reads refs, so the copy registered when the editor opened stays accurate.)
  useEffect(() => (open ? registerUnsavedChanges(hasUnsavedChanges) : undefined), [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const requestClose = async () => {
    if (submitting || deleting || asking.current) return;
    if (hasUnsavedChanges()) {
      asking.current = true;
      try {
        const discard = await confirm({
          title: "You have unsaved changes. Are you sure you want to discard them?",
          body: "What you changed here will be lost. Choose Keep Editing to go back and save it.",
          confirmLabel: "Discard Changes",
          cancelLabel: "Keep Editing",
          icon: TriangleAlert,
        });
        if (!discard) return;
      } finally {
        asking.current = false;
      }
    }
    onClose();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    try {
      await onSubmit();
    } finally {
      setSubmitting(false);
    }
  };
  return (
    <Modal
      open={open}
      onClose={() => void requestClose()}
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
              disabled={submitting || deleting}
              onClick={async () => {
                if (deleting) return;
                setDeleting(true);
                try {
                  const ok = deleteConfirm
                    ? await confirm({ title: deleteConfirm.title, body: deleteConfirm.body, confirmLabel: deleteConfirm.confirmLabel ?? deleteLabel })
                    : true;
                  if (ok) onDelete();
                } finally {
                  setDeleting(false);
                }
              }}
            >
              <Trash size={16} /> {deleteLabel}
            </button>
          )}
          <button type="button" className="btn btn-ghost" onClick={() => void requestClose()} disabled={submitting}>
            Cancel
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={submitting || deleting}>
            {submitting ? "Saving…" : submitLabel}
          </button>
        </>
      }
    >
      <form
        ref={formRef}
        id={formId}
        onSubmit={submit}
        onPointerDownCapture={takeBaseline}
        onKeyDownCapture={takeBaseline}
        onDragEnterCapture={takeBaseline}
        noValidate
        className="grid gap-4 pt-1"
      >
        {children}
      </form>
    </Modal>
  );
}
