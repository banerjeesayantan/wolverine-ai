import { createClerkClient, verifyToken } from "@clerk/backend";
import { db } from "@/lib/prisma";
import { AppError, UnauthorizedError } from "@/lib/errors";

/**
 * Authenticate API requests from the separate corporate-finance frontend.
 * Accepts a Clerk session JWT in Authorization: Bearer; falls back to the
 * same-origin Clerk session used by the original Wolverine application.
 */
export async function requireApiUser(request) {
  const authorization = request.headers.get("authorization");
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];

  if (!token) {
    const { requireUser } = await import("@/lib/auth/require-user");
    return requireUser();
  }

  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!secretKey) {
    throw new AppError("Authentication is not configured.", "AUTH_UNAVAILABLE", 503);
  }

  const frontendOrigin = process.env.FRONTEND_ORIGIN;
  if (process.env.NODE_ENV === "production" && !frontendOrigin) {
    throw new AppError("The corporate frontend origin is not configured.", "AUTH_UNAVAILABLE", 503);
  }

  let claims;
  try {
    claims = await verifyToken(token, {
      secretKey,
      ...(frontendOrigin ? { authorizedParties: [frontendOrigin] } : {}),
    });
  } catch {
    throw new UnauthorizedError("Your session is invalid or has expired.");
  }

  const clerkUserId = claims.sub;
  if (!clerkUserId) throw new UnauthorizedError();

  const existing = await db.user.findUnique({ where: { clerkUserId } });
  if (existing) return { user: existing, clerkUserId };

  // First API request may arrive before the user has visited the backend app.
  const clerk = createClerkClient({ secretKey });
  const clerkUser = await clerk.users.getUser(clerkUserId);
  const email =
    clerkUser.emailAddresses.find((item) => item.id === clerkUser.primaryEmailAddressId)?.emailAddress ||
    clerkUser.emailAddresses[0]?.emailAddress;

  if (!email) {
    throw new AppError(
      "Your Clerk account needs an email address before using Wolverine AI.",
      "EMAIL_REQUIRED",
      400,
    );
  }

  const name =
    [clerkUser.firstName, clerkUser.lastName].filter(Boolean).join(" ") ||
    email.split("@")[0];

  const user = await db.user.upsert({
    where: { clerkUserId },
    update: { email, name, imageUrl: clerkUser.imageUrl },
    create: { clerkUserId, email, name, imageUrl: clerkUser.imageUrl },
  });

  return { user, clerkUserId };
}
