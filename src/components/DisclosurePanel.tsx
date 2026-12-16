import { useId, useState, type ReactNode } from "react";

export function DisclosurePanel({ heading, meta, action, children }: {
  heading: string;
  meta: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const bodyId = useId();
  return (
    <section className="panel">
      <div className="panel-disclosure-row">
        <h2 className="panel-disclosure">
          <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={() => setOpen(previous => !previous)}>
            {heading}
            <span className="panel-disclosure-meta">
              {meta}
              <span aria-hidden="true">{open ? "▲" : "▼"}</span>
            </span>
          </button>
        </h2>
        {action}
      </div>
      <div id={bodyId} className="panel-disclosure-body" hidden={!open}>
        {open && children}
      </div>
    </section>
  );
}
