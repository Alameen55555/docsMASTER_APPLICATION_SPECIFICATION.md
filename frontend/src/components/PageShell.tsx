import type { ReactNode } from "react";

export function PageShell({ title, children, shell = false }: { title: string; children?: ReactNode; shell?: boolean }) {
  return (
    <article>
      <h1>{title}</h1>
      {shell && (
        <p className="notice" role="note">
          This module is a page shell only. Functionality is planned for a later phase and is not yet implemented.
        </p>
      )}
      {children}
    </article>
  );
}

export function FormField({ label, id, children }: { label: string; id: string; children: ReactNode }) {
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {children}
    </div>
  );
}
