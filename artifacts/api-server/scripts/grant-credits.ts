/**
 * Give (or take back) credits by hand.
 *   pnpm --filter @workspace/api-server exec tsx scripts/grant-credits.ts <userId> <amount> <reference> [note]
 * The reference (for example "beta-2027-01-ruth") makes a repeated command count once.
 */
import { creditLedgerTable, db, pool, usersTable } from "@workspace/db";
import { eq } from "drizzle-orm";

const [userId, amountText, reference, note = "Added by the studio team"] = process.argv.slice(2);
const amount = Number(amountText);
try {
  if (!userId || !reference || !Number.isSafeInteger(amount) || amount === 0) {
    throw new Error("Usage: grant-credits.ts <userId> <amount> <reference> [note]");
  }
  const [user] = await db.select({ id: usersTable.id }).from(usersTable).where(eq(usersTable.id, userId));
  if (!user) throw new Error(`No creator has the ID ${userId}.`);
  const [entry] = await db.insert(creditLedgerTable).values({
    userId, delta: amount, kind: amount > 0 ? "grant" : "adjustment", reference: `manual:${reference}`, note,
  }).onConflictDoNothing().returning();
  console.log(entry ? `Recorded ${amount} credits for ${userId}.` : `Reference "${reference}" was already used. Nothing changed.`);
} finally {
  await pool.end();
}
