import Link from "next/link";
import { requireUser } from "@/lib/auth/require-user";
import { BaseCurrencyForm } from "@/components/wolverine/actions";
import { PageHeader, Section } from "@/components/wolverine/ui";

export const metadata = { title: "Settings · Wolverine AI" };

export default async function SettingsPage() {
  const { user } = await requireUser();
  return (
    <>
      <PageHeader title="Settings" subtitle="Preferences for how your accounts are reported." />
      <Section title="Reporting currency">
        <p className="mb-4 max-w-xl text-sm text-[#8A96A8]">Used to total accounts held in different currencies on the Command Center and Cross-Border & FX pages. It does not change any account or transaction.</p>
        <BaseCurrencyForm current={user.baseCurrency} />
      </Section>
      <Section title="Profile" className="mt-8">
        <dl className="grid max-w-xl grid-cols-[8rem_1fr] gap-y-2 text-sm">
          <dt className="text-[#8A96A8]">Name</dt><dd>{user.name ?? "—"}</dd>
          <dt className="text-[#8A96A8]">Email</dt><dd>{user.email}</dd>
        </dl>
        <p className="mt-3 text-xs text-[#8A96A8]">Sign-in, password and sessions are managed from the account menu at the top right.</p>
      </Section>
      <Section title="Your data" className="mt-8">
        <p className="text-sm">Every change to a transaction is recorded in your <Link href="/risk" className="text-gold hover:underline">audit trail</Link>. Agents act only on your records and ask before changing settings or sending email.</p>
      </Section>
    </>
  );
}
