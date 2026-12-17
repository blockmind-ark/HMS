import { withAuth } from "next-auth/middleware";
import { NextRequest, NextResponse } from "next/server";
import { checkPortalAccess, getPortalFromPath } from "@/lib/security/ip-restriction";
import { validateSessionProof } from "@/lib/security/session-revocation";
import { getToken } from "next-auth/jwt";

const authMiddleware = withAuth(
  function middleware(req) {
    const token = req.nextauth.token;
    const path = req.nextUrl.pathname;
    const role = token?.role;

    // Admin routes protection
    if (path.startsWith("/admin")) {
      if (role !== "ADMIN") {
        if (role === "RECEPTIONIST") {
          return NextResponse.redirect(new URL("/receptionist", req.url));
        } else if (role === "PHARMACIST") {
          return NextResponse.redirect(new URL("/pharmacist", req.url));
        } else if (role === "DOCTOR") {
          return NextResponse.redirect(new URL("/doctor", req.url));
        }
        return NextResponse.redirect(new URL("/login", req.url));
      }
    }

    // Receptionist routes protection
    if (path.startsWith("/receptionist")) {
      if (role !== "RECEPTIONIST" && role !== "ADMIN") {
        if (role === "PHARMACIST") {
          return NextResponse.redirect(new URL("/pharmacist", req.url));
        } else if (role === "DOCTOR") {
          return NextResponse.redirect(new URL("/doctor", req.url));
        }
        return NextResponse.redirect(new URL("/login", req.url));
      }
    }

    // Pharmacist routes protection
    if (path.startsWith("/pharmacist")) {
      if (role !== "PHARMACIST" && role !== "ADMIN") {
        if (role === "RECEPTIONIST") {
          return NextResponse.redirect(new URL("/receptionist", req.url));
        } else if (role === "DOCTOR") {
          return NextResponse.redirect(new URL("/doctor", req.url));
        }
        return NextResponse.redirect(new URL("/login", req.url));
      }
    }

    // Doctor routes protection
    if (path.startsWith("/doctor")) {
      if (role !== "DOCTOR" && role !== "ADMIN") {
        if (role === "RECEPTIONIST") {
          return NextResponse.redirect(new URL("/receptionist", req.url));
        } else if (role === "PHARMACIST") {
          return NextResponse.redirect(new URL("/pharmacist", req.url));
        }
        return NextResponse.redirect(new URL("/login", req.url));
      }
    }

    return NextResponse.next();
  },
  {
    callbacks: {
      authorized: ({ token }) => !!token,
    },
    pages: {
      signIn: "/login",
    },
  }
);

export default async function proxy(req: NextRequest, event: any) {
  const path = req.nextUrl.pathname;
  if (process.env.NODE_ENV === "production" && process.env.BIOMETRIC_ENABLED !== "true" && (path.includes("/biometric") || path.startsWith("/biometric/"))) {
    return NextResponse.json({ error: "Biometric functionality is disabled for this deployment" }, { status: 503 });
  }
  const portal = getPortalFromPath(path);

  // 1. Workstation IP & Domain Authorization Check (runs before auth redirect)
  if (portal) {
    const access = checkPortalAccess(req, portal);
    if (!access.allowed) {
      if (path.startsWith("/api/")) {
        return NextResponse.json(
          {
            error: access.reason || "Workstation IP not authorized for this portal",
            clientIp: access.clientIp,
            portal,
          },
          { status: 403 }
        );
      }
      const deniedUrl = new URL("/access-denied", req.url);
      deniedUrl.searchParams.set("portal", portal);
      deniedUrl.searchParams.set("ip", access.clientIp);
      if (access.reason) {
        deniedUrl.searchParams.set("reason", access.reason);
      }
      return NextResponse.redirect(deniedUrl);
    }
  }

  // 2. Check the current database account and credential proof before page routing.
  // A signed JWT alone is not enough: a password/role reset revokes it immediately.
  try {
    const token = await getToken({ req, secret: process.env.NEXTAUTH_SECRET });
    const active = await validateSessionProof(token?.id, token?.sessionProof);
    if (!active) {
      if (path.startsWith("/api/")) return NextResponse.json({ error: "Session expired or revoked" }, { status: 401 });
      return NextResponse.redirect(new URL("/login", req.url));
    }
  } catch {
    if (path.startsWith("/api/")) return NextResponse.json({ error: "Authentication unavailable" }, { status: 401 });
    return NextResponse.redirect(new URL("/login", req.url));
  }
  // 3. Authentication & Role-based Routing Check
  return (authMiddleware as any)(req, event);
}

export const config = {
  matcher: [
    "/admin/:path*",
    "/receptionist/:path*",
    "/pharmacist/:path*",
    "/doctor/:path*",
    "/api/admin/:path*",
    "/api/receptionist/:path*",
    "/api/pharmacist/:path*",
    "/api/doctor/:path*",
    "/api/auth/biometric-identify",
    "/api/biometric/:path*",
  ],
};
