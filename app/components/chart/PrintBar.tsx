"use client";

import { ArrowLeft, Printer } from "lucide-react";
import Link from "next/link";
import { Button, buttonClass } from "@/components/ui/Button";
import { CopyButton } from "@/components/ui/CopyButton";

/** Screen-only actions on the printed page. Hidden when printing. */
export function PrintBar({ text, backHref }: { text: string; backHref: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2 print:hidden">
      <Link href={backHref} className={buttonClass("ghost")}>
        <ArrowLeft aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        Back to the visit
      </Link>
      <span className="flex-1" />
      <CopyButton text={text} label="Copy text" />
      <Button size="sm" onClick={() => window.print()}>
        <Printer aria-hidden className="h-4 w-4" strokeWidth={1.5} />
        Print or save as PDF
      </Button>
    </div>
  );
}
