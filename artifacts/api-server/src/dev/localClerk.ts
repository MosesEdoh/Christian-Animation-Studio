/**
 * LOCAL PREVIEW LOGIN — stand-in for "@clerk/express".
 *
 * build.mjs swaps this in for the real Clerk package ONLY when LOCAL_DEV_AUTH=1,
 * NODE_ENV is not "production" and the app is not running on Replit (no REPL_ID).
 * Every request is treated as one fixed, verified local creator so the studio can
 * be designed and tested on a PC without Clerk keys. Never used in published builds.
 */
import type { Request, RequestHandler } from "express";

if (process.env.NODE_ENV === "production" || process.env.REPL_ID) {
  throw new Error("Local preview login must never run in production or on Replit.");
}

const LOCAL_USER_ID = "local-dev-user";
// Use an address from the allowed list, when there is one, so the preview is not locked out.
const LOCAL_EMAIL = process.env.STUDIO_ALLOWED_EMAILS?.split(",")[0]?.trim() || "creator@localhost";

const localAuth = {
  userId: LOCAL_USER_ID,
  sessionId: "local-dev-session",
  sessionClaims: { userId: LOCAL_USER_ID, email: LOCAL_EMAIL, email_verified: true },
};

export function clerkMiddleware(..._args: unknown[]): RequestHandler {
  return (_req, _res, next) => next();
}

export function getAuth(_req: Request) {
  return localAuth;
}

export const clerkClient = {
  users: {
    async getUser(id: string) {
      return {
        id,
        externalId: LOCAL_USER_ID,
        firstName: "Local",
        lastName: "Creator",
        emailAddresses: [{ emailAddress: LOCAL_EMAIL, verification: { status: "verified" } }],
      };
    },
  },
};

console.warn("[local preview login] Clerk is replaced by a fixed local creator. For local development only.");
