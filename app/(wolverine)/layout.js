import WolverineNav from "@/components/wolverine/nav";

export const dynamic = "force-dynamic";

export default function WolverineLayout({ children }) {
  return (
    <div className="min-h-screen bg-[#0B1018] pb-16 pt-20 text-slate-200">
      <div className="mx-auto grid max-w-[1600px] gap-8 px-4 sm:px-6 lg:grid-cols-[228px_minmax(0,1fr)] lg:gap-10 lg:px-8">
        <aside className="hidden lg:block">
          <div className="sticky top-24 max-h-[calc(100vh-7rem)] overflow-y-auto border-r border-white/[0.07] pr-5 pt-7">
            <WolverineNav />
          </div>
        </aside>
        <main className="min-w-0 py-7 lg:py-9">{children}</main>
      </div>
    </div>
  );
}
