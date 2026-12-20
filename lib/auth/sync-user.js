import { currentUser } from "@clerk/nextjs/server";
import { db } from "@/lib/prisma";
import { AppError, UnauthorizedError } from "@/lib/errors";

/**
 * Create or refresh the local user row from the authenticated Clerk identity.
 * The Clerk user id is the stable key; upsert makes simultaneous first requests safe.
 */
export async function syncClerkUser(expectedClerkUserId, { required = false } = {}) {
  const clerkUser = await currentUser();
  if (!clerkUser) {
    if (required) throw new UnauthorizedError();
    return null;
  }
  if (expectedClerkUserId && clerkUser.id !== expectedClerkUserId) {
    throw new UnauthorizedError();
  }

  const email =
    clerkUser.primaryEmailAddress?.emailAddress ||
    clerkUser.emailAddresses?.[0]?.emailAddress;
  if (!email) {
    throw new AppError("Your Clerk account needs an email address before using Wolverine AI.", "EMAIL_REQUIRED", 400);
  }

  const name =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
    email.split("@")[0];

  return db.user.upsert({
    where: { clerkUserId: clerkUser.id },
    update: { email, name, imageUrl: clerkUser.imageUrl },
    create: {
      clerkUserId: clerkUser.id,
      email,
      name,
      imageUrl: clerkUser.imageUrl,
    },
  });
}
