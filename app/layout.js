import { IBM_Plex_Sans } from "next/font/google";
import "./globals.css";
import Header from "@/components/header";
import { ClerkProvider } from "@clerk/nextjs";
import { Toaster } from "sonner";

const plex = IBM_Plex_Sans({ subsets: ["latin"], weight: ["400", "500", "600"] });
const clerkConfigured = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export const metadata = {
  title: "Wolverine AI",
  description: "Financial intelligence and controlled agent operations",
};

export default function RootLayout({ children }) {
  const app = (
    <>
      <Header />
      <main className="min-h-screen">{children}</main>
      <Toaster richColors />
      <footer className="border-t border-ink-600 bg-ink-900 py-8">
        <div className="container mx-auto px-4 text-center text-sm text-[#8A96A8]">
          <p>Wolverine AI. Reference rates and AI explanations are informational, not financial advice.</p>
          <p className="mt-1">
            Started from the open-source{" "}
            <a className="text-gold hover:underline" href="https://github.com/piyush-eon/ai-finance-platform">
              AI Finance Platform
            </a>{" "}
            by piyush-eon.
          </p>
        </div>
      </footer>
    </>
  );

  return (
    <html lang="en">
      <head>
        <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      </head>
      <body className={plex.className}>
        {clerkConfigured ? <ClerkProvider>{app}</ClerkProvider> : app}
      </body>
    </html>
  );
}
