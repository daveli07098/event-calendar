import { NextResponse } from "next/server";
import { auth } from "@/lib/auth";

// Signed-out page requests are redirected here, before rendering starts. The
// pages also call redirect("/login"), but routes with a loading.tsx stream, so
// that redirect arrives as a 200 + meta refresh instead of a real 307.
// API routes are left to answer 401 themselves.
export const proxy = auth((req) => {
  if (!req.auth && !req.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.redirect(new URL("/login", req.nextUrl));
  }
});

export const config = {
  matcher: [
    "/",
    "/calendar/:path*",
    "/settings/:path*",
    "/tickets/:path*",
    "/google/:path*",
    "/api/calendars/:path*",
    "/api/events/:path*",
    "/api/google/:path*",
  ],
};
