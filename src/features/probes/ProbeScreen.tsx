import type { ReactNode } from "react";

import { WorkspaceBackLink } from "@/features/layout/WorkspaceLayout";

type ProbeScreenProps = {
  title: string;
  closeLabel: string;
  children: ReactNode;
};

export function ProbeScreen({ title, closeLabel, children }: ProbeScreenProps) {
  return (
    <section className="flex flex-1 flex-col justify-center py-16 sm:py-24">
      <h1 className="text-3xl font-black">{title}</h1>
      <div className="mt-4">
        <WorkspaceBackLink to="/">{closeLabel}</WorkspaceBackLink>
      </div>
      <div className="mt-6">{children}</div>
    </section>
  );
}
