import { redirect, type LoaderFunctionArgs } from "react-router";
import { authTokenStore, getValidToken } from "../lib/api";
import { decodeAccessToken, isTokenExpired } from "./jwt";

// Auth Guard: runs BEFORE the dashboard (and any child) renders
export async function requireAuth({ request }: LoaderFunctionArgs) {
  const token = await getValidToken();
  const claims = decodeAccessToken(token);
  if (!claims) {
    const url = new URL(request.url);
    const from = encodeURIComponent(url.pathname + url.search);
    throw redirect(`/login?redirectTo=${from}`);
  }
  return claims;
}

// Admin check
export async function requireAdmin(args: LoaderFunctionArgs) {
  const claims = await requireAuth(args);
  if (claims.role !== "ADMIN") {
    throw new Response("Not found", { status: 400 }); // 404 hides that /system exists
  }
  return null;
}

// Prevent open redirects: only allow same-site relative paths
export function safeRedirect(to: string | null, fallback = "/dashboard") {
  return to && to.startsWith("/") && !to.startsWith("//") ? to : fallback;
}

// Already loggedIn? Skip the login page
export async function redirectIfAuthed() {
  const token = await getValidToken();
  return decodeAccessToken(token) ? redirect(`/dashboard`) : null;
}
