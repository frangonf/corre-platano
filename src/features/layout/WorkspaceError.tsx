import type { ErrorComponentProps } from "@tanstack/react-router";

import { m } from "@/paraglide/messages.js";

import { WorkspaceBackLink } from "./WorkspaceLayout";

export function WorkspaceError({ error }: ErrorComponentProps) {
  return (
    <section role="alert" className="space-y-3">
      <h1>{m.common_error_generic()}</h1>
      <details>
        <summary>{m.common_technical_details()}</summary>
        <pre>{String(error)}</pre>
      </details>
      <WorkspaceBackLink to="/">{m.layout_error_home_link()}</WorkspaceBackLink>
    </section>
  );
}
