import { useId, useLayoutEffect, useRef, type ReactNode } from "react";

export function Dialog({ title, onClose, className, children }: {
  title: string;
  onClose: () => void;
  className?: string;
  children: ReactNode;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);
  const pressedOnBackdrop = useRef(false);

  useLayoutEffect(() => {
    const dialog = ref.current!;
    const previousFocus = document.activeElement;
    const previousOverflow = document.body.style.overflow;
    dialog.showModal();
    document.body.style.overflow = "hidden";
    return () => {
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (previousFocus instanceof HTMLElement && previousFocus.isConnected) previousFocus.focus();
    };
  }, []);

  return (
    <dialog
      className={className ? `modal ${className}` : "modal"}
      ref={ref}
      aria-labelledby={titleId}
      onCancel={event => { event.preventDefault(); onClose(); }}
      onPointerDown={event => { pressedOnBackdrop.current = event.target === event.currentTarget; }}
      onClick={event => { if (pressedOnBackdrop.current && event.target === event.currentTarget) onClose(); }}
    >
      <header className="modal-head">
        <h2 id={titleId}>{title}</h2>
        <button className="ghost" type="button" onClick={onClose} aria-label="Close">✕</button>
      </header>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
