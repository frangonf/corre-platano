import type { ErrorComponentProps } from "@tanstack/react-router";

import { WorkspaceBackLink } from "./WorkspaceLayout";

export function WorkspaceError({ error }: ErrorComponentProps) {
  return (
    <section role="alert" className="space-y-3">
      <h1>Something went wrong</h1>
      <p className="break-words text-stone-400">{String(error)}</p>
      <WorkspaceBackLink to="/">Back to home</WorkspaceBackLink>
    </section>
  );
}
