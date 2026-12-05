import { useRouteContext } from "@tanstack/react-router";

import { ProfilePage } from "./ProfilePage";

export function ProfileScreen() {
  const { metrics } = useRouteContext({ from: "/settings/profile" });
  return <ProfilePage api={metrics} />;
}
