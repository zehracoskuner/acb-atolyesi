import { useSession } from "../lib/session";
import { Outlet, useLocation } from "react-router-dom";
import { TourManager } from "./tour/TourManager";
import { membershipStep } from "../lib/terms";
import { useContext } from "react";
import { WebAppearanceContext } from "../lib/webAppearance";
import "../styles/WebAppearance.css";

export default function Layout() {
  const location = useLocation();
  const { status, user } = useSession();
  const appearance = useContext(WebAppearanceContext);
  const userId = user?._id || user?.id;

  return <div className="web-appearance" data-web-theme={appearance.theme}>
    <Outlet context={appearance} />
    {status === "authenticated" && userId && !membershipStep(user) &&
      <TourManager key={`${userId}:${location.key}`} userId={String(userId)} currentPath={location.pathname}
        routeKey={location.key} legacyCompleted={user.tourCompleted} serverProgress={user.tourProgress} />}
  </div>;
}
