import { createRootRouteWithContext } from "@tanstack/react-router";

import { WorkspaceLayout } from "@/features/layout/WorkspaceLayout";
import type { AppRouterContext } from "@/router-context";

export const Route = createRootRouteWithContext<AppRouterContext>()({
  component: WorkspaceLayout,
});
