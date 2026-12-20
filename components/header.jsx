import Link from "next/link";
import { Suspense } from "react";
import { Show, SignInButton, UserButton } from "@clerk/nextjs";
import { checkUser } from "@/lib/checkUser";
import { Logo } from "@/components/wolverine/logo";
import WolverineNav from "@/components/wolverine/nav";

const clerkConfigured = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY
);

const Header = async () => {
  if (!clerkConfigured) {
    return (
      <header className="fixed top-0 z-50 w-full border-b border-ink-600 bg-ink-900/95 backdrop-blur">
        <div className="container mx-auto flex h-14 items-center justify-between px-4">
          <Link href="/" aria-label="Wolverine AI home">
            <Logo />
          </Link>
          <span className="text-xs text-[#8A96A8]">Authentication not configured</span>
        </div>
      </header>
    );
  }

  await checkUser();

  return (
    <header className="fixed top-0 z-50 w-full border-b border-ink-600 bg-ink-900/95 backdrop-blur">
      <div className="container mx-auto px-4">
        <div className="flex h-14 items-center justify-between gap-6">
          <Link href="/" aria-label="Wolverine AI home">
            <Logo />
          </Link>

          <Suspense fallback={null}>
          <Show when="signed-in">
            <div className="hidden flex-1 md:block">
              <WolverineNav />
            </div>
          </Show>
        </Suspense>

          <div className="flex items-center gap-3">
            <Show when="signed-in">
              <Link
                href="/transaction/create"
                className="rounded bg-gold px-3 py-1.5 text-sm font-medium text-ink-950 hover:bg-gold-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gold"
              >
                Add transaction
              </Link>
              <UserButton appearance={{ elements: { avatarBox: "w-8 h-8" } }} />
            </Show>
            <Show when="signed-out">
              <SignInButton forceRedirectUrl="/command-center">
                <button className="rounded border border-ink-500 px-3 py-1.5 text-sm text-[#EDEFF3] hover:border-gold hover:text-gold">
                  Log in
                </button>
              </SignInButton>
            </Show>
          </div>
        </div>
        <Show when="signed-in">
          <div className="pb-2 md:hidden">
            <WolverineNav />
          </div>
        </Show>
      </div>
    </header>
  );
};

export default Header;
