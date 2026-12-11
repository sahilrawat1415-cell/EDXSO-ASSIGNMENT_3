import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { proxy } from "@/proxy";

const SAVED_ENV = {
  SPACE_ID: process.env.SPACE_ID,
  SPACE_HOST: process.env.SPACE_HOST,
  RENDER: process.env.RENDER,
  RENDER_EXTERNAL_HOSTNAME: process.env.RENDER_EXTERNAL_HOSTNAME,
  RAILWAY_ENVIRONMENT: process.env.RAILWAY_ENVIRONMENT,
  RAILWAY_PUBLIC_DOMAIN: process.env.RAILWAY_PUBLIC_DOMAIN,
  OPENCREWBOT_ALLOWED_HOSTS: process.env.OPENCREWBOT_ALLOWED_HOSTS,
  OPENCREWBOT_AUTH_PASSWORD: process.env.OPENCREWBOT_AUTH_PASSWORD,
};

afterEach(() => {
  for (const [k, v] of Object.entries(SAVED_ENV)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

describe("Proxy host, Hugging Face Spaces & Basic Auth guards", () => {
  it("allows localhost API requests and blocks unlisted Host headers", () => {
    const okReq = new NextRequest("http://127.0.0.1:3000/api/settings", {
      headers: { host: "127.0.0.1:3000" },
    });
    expect(proxy(okReq).status).toBe(200);

    const badReq = new NextRequest("http://127.0.0.1:3000/api/settings", {
      headers: { host: "evil.example.com" },
    });
    expect(proxy(badReq).status).toBe(403);
  });

  it("allows Hugging Face Spaces reverse-proxy host, multi-value X-Forwarded-Host, and SPACE_HOST origin", () => {
    process.env.SPACE_ID = "user/opencrewbot-2";
    process.env.SPACE_HOST = "user-opencrewbot-2.hf.space";

    const hfPost = new NextRequest("http://localhost:7860/api/chat", {
      method: "POST",
      headers: {
        host: "localhost:7860",
        "x-forwarded-host": "user-opencrewbot-2.hf.space, internal-proxy",
        origin: "https://user-opencrewbot-2.hf.space",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(proxy(hfPost).status).toBe(200);

    const hfOriginFallback = new NextRequest("http://localhost:7860/api/chat", {
      method: "POST",
      headers: {
        host: "localhost:7860",
        origin: "https://user-opencrewbot-2.hf.space",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(proxy(hfOriginFallback).status).toBe(200);

    const badOrigin = new NextRequest("http://localhost:7860/api/chat", {
      method: "POST",
      headers: {
        host: "localhost:7860",
        origin: "https://evil.example.com",
        "sec-fetch-site": "same-origin",
      },
    });
    expect(proxy(badOrigin).status).toBe(403);
  });

  it("enforces optional HTTP Basic Auth while keeping /api/health unauthenticated", () => {
    process.env.OPENCREWBOT_AUTH_PASSWORD = "secret-password";

    const healthReq = new NextRequest("http://127.0.0.1:3000/api/health", {
      headers: { host: "127.0.0.1:3000" },
    });
    expect(proxy(healthReq).status).toBe(200);

    const unauthReq = new NextRequest("http://127.0.0.1:3000/api/settings", {
      headers: { host: "127.0.0.1:3000" },
    });
    expect(proxy(unauthReq).status).toBe(401);

    const token = Buffer.from("admin:secret-password").toString("base64");
    const authReq = new NextRequest("http://127.0.0.1:3000/api/settings", {
      headers: { host: "127.0.0.1:3000", authorization: `Basic ${token}` },
    });
    expect(proxy(authReq).status).toBe(200);
  });
});
