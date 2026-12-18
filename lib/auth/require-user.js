import { auth } from "@clerk/nextjs/server";
import { db } from "@/lib/prisma";
import { UnauthorizedError, NotFoundError } from "@/lib/errors";

/** Resolve the authenticated Clerk user to our DB user. Every protected action starts here. */
export async function requireUser() {
  const { userId: clerkUserId } = await auth();
  if (!clerkUserId) throw new UnauthorizedError();
  const user = await db.user.findUnique({ where: { clerkUserId } });
  if (!user) throw new NotFoundError("User not found");
  return { user, clerkUserId };
}
