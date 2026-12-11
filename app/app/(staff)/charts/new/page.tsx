import { connection } from "next/server";
import { NewChartForm } from "@/components/chart/NewChartForm";
import { PageHeading } from "@/components/ui/Card";
import { requirePageUser } from "@/lib/auth";
import { listSamples } from "@/lib/samples";

export default async function NewChartPage() {
  await connection();
  await requirePageUser("provider");
  const samples = await listSamples();
  return (
    <div className="flex flex-col">
      <section className="mx-auto w-full max-w-[1200px] px-6 pt-10 pb-12">
        <PageHeading before="New" highlight="visit">
          Upload one visit&apos;s documents (the note, an addendum, the after visit summary, a phone note) as a PDF, scanned pages, photos or text, or start from a sample visit. Pages are read on this server first; nothing goes to Sully until you press Read the plan.
        </PageHeading>
      </section>
      <section className="bg-cream">
        <div className="mx-auto w-full max-w-[1200px] px-6 py-12">
          <NewChartForm samples={samples} />
        </div>
      </section>
    </div>
  );
}
