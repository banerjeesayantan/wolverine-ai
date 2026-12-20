import Link from "next/link";
import { SignedIn, SignedOut, SignInButton, UserButton } from "@clerk/nextjs";
import { checkUser } from "@/lib/checkUser";
import { Logo } from "@/components/wolverine/logo";
import WolverineNav from "@/components/wolverine/nav";

const clerkConfigured = Boolean(
  process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY && process.env.CLERK_SECRET_KEY
);

const Header = async () => {
  if (clerkConfigured) await checkUser();

  return (
    <header className="fixed inset-x-0 top-0 z-50 border-b border-white/[0.07] bg-[#0B1018]/95 backdrop-blur-xl">
      <div className="mx-auto flex h-[68px] max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
        <Link href="/" aria-label="Wolverine AI home"><Logo /></Link>
        <div className="hidden items-center gap-2 text-[11px] text-slate-500 sm:flex">
          <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
          CORPORATE FINANCE WORKSPACE
        </div>
        <div className="flex items-center gap-3">
          {clerkConfigured ? (
            <>
              <SignedIn>
                <Link href="/transaction/create" className="rounded-xl bg-amber-400 px-3.5 py-2 text-xs font-semibold text-[#17130B] transition hover:bg-amber-300">
                  + Record expense
                </Link>
                <UserButton appearance={{ elements: { avatarBox: "h-8 w-8" } }} />
              </SignedIn>
              <SignedOut>
                <SignInButton forceRedirectUrl="/command-center">
                  <button className="rounded-xl border border-white/10 px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-amber-400/40">Sign in</button>
                </SignInButton>
              </SignedOut>
            </>
          ) : <span className="rounded-full border border-amber-400/20 bg-amber-400/[0.07] px-3 py-1.5 text-[10px] font-medium text-amber-200">AUTH SETUP REQUIRED</span>}
        </div>
      </div>
      {clerkConfigured && <SignedIn><div className="border-t border-white/[0.05] px-4 py-2 lg:hidden"><WolverineNav /></div></SignedIn>}
    </header>
  );
};

export default Header;
