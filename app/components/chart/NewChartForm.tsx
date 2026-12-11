"use client";

import { FileStack, FileUp, LoaderCircle } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { ErrorNotice } from "@/components/ui/ErrorNotice";
import { Field, Input, Select, Textarea } from "@/components/ui/Field";
import { api, asAppError, postJson } from "@/lib/client";
import type { SampleChart } from "@/lib/samples";
import type { AppError } from "@/lib/types";

const MAX = 25 * 1024 * 1024;
export function NewChartForm({ samples }: { samples: SampleChart[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"file" | "text">("file");
  const [files, setFiles] = useState<File[]>([]);
  const [text, setText] = useState("");
  const [f, setF] = useState({ patientName: "", dob: "", sex: "", title: "", visitDate: new Date().toLocaleDateString("en-CA") });
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<AppError | null>(null);
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF({ ...f, [k]: v });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!f.patientName.trim()) return setError({ title: "Check the form", message: "Add the patient's name. Pages naming anyone else are excluded." });
    setBusy("upload");
    try {
      let id: string;
      if (mode === "file") {
        if (!files.length) throw Object.assign(new Error("Choose a file first."), { appError: { title: "No file", message: "Choose a file first." } });
        if (files.reduce((n, x) => n + x.size, 0) > MAX) throw new Error("Uploads can be at most 25 MB.");
        const form = new FormData();
        for (const file of files) form.append("file", file);
        for (const [k, v] of Object.entries(f)) if (v) form.append(k, v);
        ({ id } = await api<{ id: string }>("/api/charts", { method: "POST", body: form }));
      } else {
        ({ id } = await postJson<{ id: string }>("/api/charts", { ...f, text }));
      }
      router.push(`/charts/${id}`);
    } catch (err) {
      setError(asAppError(err));
      setBusy(null);
    }
  }

  async function loadSample(slug: string) {
    setError(null);
    setBusy(slug);
    try {
      const { id } = await postJson<{ id: string }>("/api/charts", { sample: slug });
      router.push(`/charts/${id}`);
    } catch (err) {
      setError(asAppError(err));
      setBusy(null);
    }
  }

  return (
    <div className="grid gap-8 lg:grid-cols-[460px_1fr]">
      <form onSubmit={submit} className="flex h-fit flex-col gap-5 rounded-[16px] border border-fog bg-paper p-6 md:p-8">
        <h2 className="flex items-center gap-2 text-[20px] font-medium">
          <FileUp aria-hidden className="h-5 w-5" strokeWidth={1.5} /> The patient&apos;s sources
        </h2>
        <div role="tablist" aria-label="How to add the visit" className="flex w-fit gap-1 rounded-[24px] border border-fog p-1">
          {(["file", "text"] as const).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)} className={`rounded-full px-4 py-1.5 text-[14px] ${mode === m ? "bg-ink font-medium text-paper" : "hover:bg-cream"}`}>
              {m === "file" ? "Upload a file" : "Paste text"}
            </button>
          ))}
        </div>
        {mode === "file" ? (
          <Field label="Visit documents" htmlFor="file" hint="The note, any addendum, the after visit summary and phone notes, in one PDF or several files. Scanned pages are read by OCR. Up to 25 MB and 120 pages. Synthetic or de-identified records only until you have a BAA in place.">
            <Input id="file" type="file" accept=".pdf,.tif,.tiff,.png,.jpg,.jpeg,.txt,.md" multiple onChange={(e) => setFiles(Array.from(e.target.files ?? []))} />
          </Field>
        ) : (
          <Field label="Visit text" htmlFor="text" hint='Separate pages with a line like "===== PAGE 2 =====" so citations point to the right page. Without markers, the text is split into pages of about 3,000 characters.'>
            <Textarea id="text" rows={10} value={text} onChange={(e) => setText(e.target.value)} />
          </Field>
        )}
        <Field label="Patient name" htmlFor="patientName" hint="Pages that name another patient are excluded.">
          <Input id="patientName" value={f.patientName} onChange={(e) => set("patientName", e.target.value)} required />
        </Field>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Date of birth" htmlFor="dob" hint="Optional. Without it, the most common one on the pages is used.">
            <Input id="dob" type="date" value={f.dob} onChange={(e) => set("dob", e.target.value)} />
          </Field>
          <Field label="Sex" htmlFor="sex">
            <Select id="sex" value={f.sex} onChange={(e) => set("sex", e.target.value)}>
              <option value="">Not given</option>
              <option value="female">Female</option>
              <option value="male">Male</option>
            </Select>
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Visit date" htmlFor="visitDate" hint="Every &quot;in 3 months&quot; in the plan counts from this day.">
            <Input id="visitDate" type="date" value={f.visitDate} onChange={(e) => set("visitDate", e.target.value)} required />
          </Field>
          <Field label="Visit" htmlFor="title" hint='e.g. "Diabetes follow-up" or "Well child visit".'>
            <Input id="title" value={f.title} onChange={(e) => set("title", e.target.value)} />
          </Field>
        </div>
        {error ? <ErrorNotice error={error} /> : null}
        <Button type="submit" disabled={Boolean(busy)}>
          {busy === "upload" ? <LoaderCircle aria-hidden className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : null}
          {busy === "upload" ? "Reading the pages" : "Add the visit"}
        </Button>
        <p className="text-[12px] text-graphite">Reading scanned pages takes about a second per page. Reading the plan with Sully is the next step, then you decide each item.</p>
      </form>

      <section aria-labelledby="samples-title" className="flex flex-col gap-4">
        <h2 id="samples-title" className="flex items-center gap-2 text-[20px] font-medium">
          <FileStack aria-hidden className="h-5 w-5" strokeWidth={1.5} /> Or start from a sample visit
        </h2>
        <p className="text-[14px] text-graphite">Synthetic visits with the problems real plans have: labs with no test named, a referral with no date, an after visit summary that gives a different time frame than the note, an MRI cancelled in an addendum, a vaccine given today, an order written for a spouse, a page from another patient, a scanned page, text addressed to an AI.</p>
        <ul className="grid gap-3 md:grid-cols-2">
          {samples.map((s) => (
            <li key={s.slug}>
              <button
                type="button"
                onClick={() => loadSample(s.slug)}
                disabled={Boolean(busy)}
                className="flex h-full w-full flex-col items-start gap-2 rounded-[16px] border border-fog bg-paper p-5 text-left hover:border-silver disabled:opacity-60"
              >
                <span className="flex w-full items-center justify-between gap-2">
                  <span className="text-[16px] font-medium">{s.title}</span>
                  {busy === s.slug ? <LoaderCircle aria-label="Loading" className="h-4 w-4 animate-spin" strokeWidth={1.5} /> : null}
                </span>
                <span className="text-[14px] text-graphite">{s.description}</span>
                <span className="flex flex-wrap gap-1.5">
                  <Badge tone="outline">{s.pageCount} pages</Badge>
                  {s.scanned?.length ? <Badge tone="outline">{s.scanned.length} scanned</Badge> : null}
                  {s.visit?.setting ? <Badge tone="outline">{s.visit.setting}</Badge> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
