import { SignIn } from "@clerk/nextjs";

const clerkConfigured = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY
);

export default function Page() {
  if (!clerkConfigured) {
    return (
      <section className="mx-auto flex min-h-[70vh] max-w-xl flex-col items-center justify-center px-6 text-center">
        <h1 className="text-2xl font-semibold text-[#EDEFF3]">Sign-in is not configured</h1>
        <p className="mt-3 text-sm text-[#8A96A8]">
          Add both Clerk development keys to the local environment to enable authentication.
        </p>
      </section>
    );
  }

  return <SignIn />;
}
