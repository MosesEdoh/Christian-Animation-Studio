import type { RequestHandler } from "express";
import { clerkClient, getAuth } from "@clerk/express";
import { and, eq } from "drizzle-orm";
import { db, studioTrustedDevicesTable } from "@workspace/db";
import { hashTrustedDeviceToken, readTrustedDeviceToken } from "../lib/trustedDevice";
import { requireAuth } from "./requireAuth";

const verifiedUserCache = new Map<string, { emails: string[]; expiresAt: number }>();
const DEVICE_MANAGEMENT_PATHS = new Set([
  "/trusted-device/status",
  "/trusted-device/enroll",
  "/trusted-device/revoke",
]);

// The account's verified addresses as Clerk holds them, or null if the lookup failed.
async function verifiedEmails(userId: string): Promise<string[] | null> {
  const cached = verifiedUserCache.get(userId);
  if (cached && cached.expiresAt > Date.now()) return cached.emails;
  try {
    const user = await clerkClient.users.getUser(userId);
    const emails = user.emailAddresses
      .filter(address => address.verification?.status === "verified")
      .map(address => (address.emailAddress ?? "").trim().toLowerCase());
    verifiedUserCache.set(userId, { emails, expiresAt: Date.now() + 5 * 60 * 1000 });
    return emails;
  } catch {
    return null;
  }
}

async function hasVerifiedEmail(userId: string, claims: Record<string, unknown> | null | undefined): Promise<boolean> {
  const emailVerified = claims?.email_verified;
  if (emailVerified === true || emailVerified === "true") return true;
  if (emailVerified === false || emailVerified === "false") return false;
  return Boolean((await verifiedEmails(userId))?.length);
}

/** Comma-separated STUDIO_ALLOWED_EMAILS. Empty means no list is enforced. */
function allowedEmails(): string[] {
  return (process.env.STUDIO_ALLOWED_EMAILS ?? "")
    .split(",").map(email => email.trim().toLowerCase()).filter(Boolean);
}

export const requireStudioAccess: RequestHandler = async (req, res, next) => {
  res.setHeader("Cache-Control", "private, no-store");
  res.vary("Cookie");
  res.vary("Authorization");
  res.vary("X-Studio-Device");
  const auth = getAuth(req);
  if (!auth.userId) {
    res.status(401).json({ error: "Sign in to access the private studio." });
    return;
  }
  const claims = auth.sessionClaims as Record<string, unknown> | null;
  if (!await hasVerifiedEmail(auth.userId, claims)) {
    res.status(403).json({ error: "Use a verified email address to access the studio." });
    return;
  }
  // Checked on every request, so removing an address also shuts out devices it
  // already trusted. Matched against Clerk's records, never a claimed email.
  const allowed = allowedEmails();
  if (allowed.length && !(await verifiedEmails(auth.userId))?.some(email => allowed.includes(email))) {
    res.status(403).json({ error: "This account is not on the studio's allowed list." });
    return;
  }

  const isDeviceManagementRoute =
    req.baseUrl.endsWith("/studio") && DEVICE_MANAGEMENT_PATHS.has(req.path);
  if (!isDeviceManagementRoute) {
    const token = readTrustedDeviceToken(req);
    if (!token) {
      res.status(403).json({ error: "Trust this device before opening the studio." });
      return;
    }
    const [device] = await db
      .select({ id: studioTrustedDevicesTable.id })
      .from(studioTrustedDevicesTable)
      .where(and(
        eq(studioTrustedDevicesTable.tokenHash, hashTrustedDeviceToken(token)),
        // A browser trusted by one creator does not open another creator's studio.
        eq(studioTrustedDevicesTable.createdByUserId, String(claims?.userId ?? "")),
      ))
      .limit(1);
    if (!device) {
      res.status(403).json({ error: "Trust this device before opening the studio." });
      return;
    }
  }

  return requireAuth(req, res, next);
};
