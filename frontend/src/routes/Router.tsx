import {
  createBrowserRouter,
  redirect,
} from "react-router";
import Home from "../pages/Home";
import Login from "../pages/public/Login";
import UserLayout from "../pages/users/UserLayout";
import Support from "../pages/common/Help";
import Chat from "../pages/common/Chat";
import RootError from "../pages/public/RootError";
import NotFound from "../pages/public/NotFound";
import { loginAction, logoutAction, redirectIfAuthed, requireAdmin, requireAuth } from "../auth/guard";
import type { ComponentType } from "react";

// Map a default-exported page to lazy()
export const lazyPage = (load: () => Promise<{ default: ComponentType }>) => ({
    lazy: () =>
        load().then((m) => ({
            Component: m.default,
        })),
});

export const router = createBrowserRouter([
  {
    ErrorBoundary: RootError,
    children: [
      {
        path: "/",
        Component: Home,
      },
      {
        path: "/support",
        Component: Support,
      },
      {
        path: "/chat",
        Component: Chat,
        loader: requireAuth,
      },
      {
        path: "/login",
        Component: Login,
        loader: redirectIfAuthed,
        action: loginAction,
      },
      {
        path: "/logout",
        loader: () => redirect("/"),
        action: logoutAction,
      },
      {
        path: "/logout-all",
        loader: () => redirect("/"),
        action: logoutAction,
      },
      {
        path: "/dashboard",
        Component: UserLayout,
        loader: requireAuth,
        children: [
          {
            index: true,
            ...lazyPage(() => import("../pages/users/UserDashboard")),
          },
          {
            path: "incidents",
            ...lazyPage(() => import("../pages/common/Incidents")),
          },
          {
            path: "incidents/:incidentId",
            children: [
              {
                index: true,
                ...lazyPage(() => import("../pages/common/IncidentDetails")),
              },
              {
                path: "postmortem",
                ...lazyPage(() => import("../pages/users/Postmortem")),
              },
            ],
          },
          {
            path: "account",
            ...lazyPage(() => import("../pages/users/Settings")),
          },
          {
            path: "investigations",
            children: [
              {
                index: true,
                ...lazyPage(() => import("../pages/common/Investigation")),
              },
              {
                path: ":id/evidences",
                ...lazyPage(() => import("../pages/common/Evidence")),
              },
            ],
          },
        ],
      },
      {
        path: "/system",
        loader: requireAdmin, // guards every child
        children: [
          { index: true, loader: () => redirect("/system/users") },
          { path: "users", ...lazyPage(() => import("../pages/system/Users")) },
          { path: "teams", ...lazyPage(() => import("../pages/system/Teams")) },
          {
            path: "services",
            ...lazyPage(() => import("../pages/system/Services")),
          },
          {
            path: "policies",
            ...lazyPage(() => import("../pages/system/Policies")),
          },
          {
            path: "notifications",
            ...lazyPage(() => import("../pages/system/DeadNotifications")),
          },
          {
            path: "incidents",
            ...lazyPage(() => import("../pages/system/DeadIncidents")),
          },
        ],
      },

      { path: "*", Component: NotFound },
    ],
  },
]);
