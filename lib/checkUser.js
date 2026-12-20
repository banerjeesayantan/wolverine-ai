import { syncClerkUser } from "@/lib/auth/sync-user";

// Keep the header's user bootstrap race-safe; requireUser also performs this sync
// so protected actions never depend on the header rendering first.
export const checkUser = () => syncClerkUser();
