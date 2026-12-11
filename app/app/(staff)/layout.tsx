import { TopBar } from "@/components/TopBar";
import { getCurrentUser } from "@/lib/auth";
import { isDemoMode } from "@/lib/config";

export default async function StaffLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser();
  return (
    <>
      <TopBar demo={isDemoMode()} user={user} />
      <main className="flex flex-1 flex-col">{children}</main>
      <footer className="mx-auto w-full max-w-[1200px] px-6 py-10 text-[14px] text-graphite">
        Built on Sully Text to JSON and Sully M1. Every item comes from a page you can open. Plain code works out the due dates, sets aside what is not an order and flags the gaps; M1 only writes the patient&apos;s next steps and the questions, and plain code checks them. Nothing is ordered by this app: staff decide each item and sign the worklist. Not medical advice.
      </footer>
    </>
  );
}
