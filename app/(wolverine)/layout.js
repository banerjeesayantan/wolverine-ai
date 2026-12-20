export const dynamic = "force-dynamic";

export default function WolverineLayout({ children }) {
  return (
    <div className="min-h-screen bg-ink-900 pb-16 pt-28 text-[#D5DAE3] md:pt-24">
      <div className="container mx-auto px-4">{children}</div>
    </div>
  );
}
