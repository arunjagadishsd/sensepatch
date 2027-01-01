import { Suspense } from "react";
import { SensePatchStudio } from "@/components/SensePatchStudio";

function StudioShellFallback() {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#09090b] text-zinc-100">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-zinc-800/90 bg-[#111113] px-4">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-md border border-emerald-500/30 bg-emerald-500/10" />
          <div className="space-y-1">
            <div className="h-3.5 w-24 rounded bg-zinc-800" />
            <div className="h-2.5 w-36 rounded bg-zinc-900" />
          </div>
        </div>
        <div className="h-6 w-36 rounded-full border border-zinc-800 bg-[#18181b]" />
      </header>
      <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[minmax(0,1.08fr)_minmax(0,0.92fr)]">
        <div className="border-b border-zinc-800 bg-[#09090b] lg:border-b-0 lg:border-r" />
        <div className="bg-[#09090b]" />
      </main>
    </div>
  );
}

export default function Home() {
  return (
    <Suspense fallback={<StudioShellFallback />}>
      <SensePatchStudio />
    </Suspense>
  );
}
