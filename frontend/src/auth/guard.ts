import { redirect, type LoaderFunctionArgs } from "react-router";
import { getValidToken } from "../lib/api";
import { decodeAccessToken } from "./jwt";
import type { userRole } from "./auth.api";

// Auth Guard: runs BEFORE the dashboard (and any child) renders
export async function requireAuth({ request }: LoaderFunctionArgs) {
  const token = await getValidToken({ forceRefresh: true });
  const claims = decodeAccessToken(token);
  if (!claims) {
    const url = new URL(request.url);
    const from = encodeURIComponent(url.pathname + url.search);
    throw redirect(`/login?redirectTo=${from}`);
  }
  return claims;
}

// Admin check: hides /system routes with a 404 for non-Admins
export async function requireAdmin(args: LoaderFunctionArgs) {
  const claims = await requireAuth(args);
  if (claims.role !== "ADMIN") {
    throw new Response("Not Found", { status: 404, statusText: "Not Found" });
  }
  return claims;
}

export function requireRole(allowed: readonly userRole[]) {
  return async (args: LoaderFunctionArgs) => {
    const claims = await requireAuth(args);
    if (!allowed.includes(claims.role)) {
      throw new Response("Forbidden", { status: 403, statusText: "Forbidden" });
    }
    return claims;
  };
}

// Prevent open redirects: only allow same-site relative paths
export function safeRedirect(to: string | null, fallback = "/dashboard") {
  return to && to.startsWith("/") && !to.startsWith("//") ? to : fallback;
}

// Already logged in? Skip the login page
export async function redirectIfAuthed() {
  const token = await getValidToken();
  return decodeAccessToken(token) ? redirect("/dashboard") : null;
}
