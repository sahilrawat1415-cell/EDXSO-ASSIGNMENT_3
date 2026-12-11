// The API has no sign-in: it trusts whoever can reach it, which should only be
// you, on this machine. Two layers keep it that way:
//
// - Network: `pnpm dev` / `pnpm start` listen on 127.0.0.1 only, so other
//   devices can't connect at all. That binding is the real boundary.
// - Browser: this guard refuses requests from other websites (so a page you
//   visit can't send messages, approve actions or add servers through your
//   browser) and requests addressed to any host but localhost (DNS rebinding).
//   Browsers can't forge these headers, but other programs can, so this is not
//   a substitute for the loopback binding or for real sign-in.
import { NextResponse, type NextRequest } from "next/server";

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

function allowedHosts(): Set<string> {
  const autoCloudHosts = [
    process.env.RENDER_EXTERNAL_HOSTNAME,
    process.env.RAILWAY_PUBLIC_DOMAIN,
    process.env.SPACE_HOST,
  ];
  const extra = [...(process.env.OPENCREWBOT_ALLOWED_HOSTS ?? "").split(","), ...autoCloudHosts]
    .map((h) => (h ?? "").trim().toLowerCase())
    .filter(Boolean);
  return new Set([...LOCAL_HOSTS, ...extra]);
}

function hostname(hostHeader: string | null): string {
  if (!hostHeader) return "";
  // Strip the port, keeping IPv6 brackets intact.
  return hostHeader.startsWith("[") ? hostHeader.slice(0, hostHeader.indexOf("]") + 1) : hostHeader.split(":")[0];
}

function unauthorized() {
  return new NextResponse("Authentication required.", {
    status: 401,
    headers: { "WWW-Authenticate": 'Basic realm="OpenCrewBot 2.0"' },
  });
}

function authorizedBasicAuth(request: NextRequest, password: string): boolean {
  const header = request.headers.get("authorization") ?? "";
  if (!header.startsWith("Basic ")) return false;
  try {
    const decoded = atob(header.slice("Basic ".length));
    const idx = decoded.indexOf(":");
    const provided = idx >= 0 ? decoded.slice(idx + 1) : decoded;
    return provided === password;
  } catch {
    return false;
  }
}

const forbidden = (why: string) => NextResponse.json({ error: `Blocked: ${why}` }, { status: 403 });

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  if (path === "/api/health") {
    return NextResponse.next();
  }

  const authPassword = process.env.OPENCREWBOT_AUTH_PASSWORD?.trim();
  if (authPassword && !authorizedBasicAuth(request, authPassword)) {
    return unauthorized();
  }

  if (!path.startsWith("/api/")) {
    return NextResponse.next();
  }

  const host = request.headers.get("host");
  const trustProxy = Boolean(process.env.RENDER || process.env.RAILWAY_ENVIRONMENT || process.env.SPACE_ID);
  const rawForwardedHost = trustProxy ? request.headers.get("x-forwarded-host") : null;
  const forwardedHost = rawForwardedHost?.split(",")[0]?.trim() || null;
  const allowed = allowedHosts();
  const hostOk =
    allowed.has(hostname(host).toLowerCase()) ||
    Boolean(forwardedHost && allowed.has(hostname(forwardedHost).toLowerCase()));
  if (!hostOk) {
    return forbidden("OpenCrewBot only answers on localhost. Set OPENCREWBOT_ALLOWED_HOSTS to serve it on another host name.");
  }

  // Browsers label every request with where it came from. Only same-origin
  // requests (the app itself) and direct navigation are allowed through.
  const site = request.headers.get("sec-fetch-site");
  if (site && site !== "same-origin" && site !== "none") return forbidden("cross-site request.");

  const origin = request.headers.get("origin");
  if (origin) {
    let originHost = "";
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return forbidden("bad origin.");
    }
    const originName = hostname(originHost);
    const trustedOriginHosts = new Set(
      [
        host?.toLowerCase(),
        forwardedHost?.toLowerCase(),
        ...(trustProxy
          ? [process.env.SPACE_HOST, process.env.RENDER_EXTERNAL_HOSTNAME, process.env.RAILWAY_PUBLIC_DOMAIN]
          : []),
      ]
        .map((v) => v?.trim().toLowerCase())
        .filter((v): v is string => Boolean(v)),
    );
    if (!trustedOriginHosts.has(originHost) && !(trustProxy && allowed.has(originName) && !LOCAL_HOSTS.has(originName))) {
      return forbidden("cross-origin request.");
    }
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|icon.svg|apple-icon).*)"],
};
