import type { Metadata } from "next";

import { Checker } from "@/components/checker/checker";

export const metadata: Metadata = {
  title: "Check a segment",
  description:
    "Enter a sidewalk segment's recorded width, crossing and curb height to see which accessibility criteria it meets, compared with the Amsterdam data.",
};

export default function CheckPage() {
  return (
    <div className="mx-auto w-full max-w-[1280px] space-y-8 px-4 py-10 sm:px-6">
      <header className="max-w-3xl space-y-3">
        <p className="eyebrow">Segment checker</p>
        <h1 className="text-3xl font-bold tracking-tight text-ink sm:text-4xl">Check a sidewalk segment</h1>
        <p className="prose-am text-lg">
          Describe a segment the way the Amsterdam dataset records it. You get a transparent criteria check first and the
          original machine-learning model second. The two differ in a few revealing cases.
        </p>
      </header>
      <Checker />
    </div>
  );
}
