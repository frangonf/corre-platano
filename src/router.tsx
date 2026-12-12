import { m } from "@/paraglide/messages.js";
import { createHashHistory, createRouter } from "@tanstack/react-router";

import { WorkspaceError } from "./features/layout/WorkspaceError";
import type { AppRouterContext } from "./router-context";
import { routeTree } from "./routeTree.gen";

export function createAppRouter(context: AppRouterContext) {
  // Hash history keeps deep links working inside the Tauri WebView, where
  // path-based URLs are served from the application bundle.
  const history = createHashHistory();
  return createRouter({
    routeTree,
    history,
    context,
    defaultPreload: "intent",
    scrollRestoration: true,
    defaultPendingComponent: () => <p role="status">{m.common_loading()}</p>,
    defaultErrorComponent: WorkspaceError,
  });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
