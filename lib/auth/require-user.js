import { auth } from "@clerk/nextjs/server";
import { db } from "@/lib/prisma";
import { UnauthorizedError } from "@/lib/errors";
import { syncClerkUser } from "@/lib/auth/sync-user";

/** Resolve the authenticated Clerk identity to a local user, including first sign-in. */
export async function requireUser() {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) throw new UnauthorizedError();

  const user =
    (await db.user.findUnique({ where: { clerkUserId } })) ||
    (await syncClerkUser(clerkUserId, { required: true }));

  return { user, clerkUserId };
}
