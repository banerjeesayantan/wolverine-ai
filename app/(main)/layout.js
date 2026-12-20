export const dynamic = "force-dynamic";

const MainLayout = ({ children }) => {
  return (
    <div className="dark min-h-screen bg-ink-900 pb-16 pt-28 text-foreground">
      <div className="container mx-auto px-4">{children}</div>
    </div>
  );
};

export default MainLayout;
