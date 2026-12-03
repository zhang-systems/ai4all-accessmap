import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl space-y-4 px-4 py-20">
      <p className="eyebrow">404</p>
      <h1 className="text-3xl font-bold text-ink">This page isn&apos;t on the map</h1>
      <p className="prose-am">The address may have changed. Try one of the main sections instead.</p>
      <ul className="flex flex-wrap gap-3">
        <li><Link className="font-bold text-brand underline underline-offset-4" href="/">Home</Link></li>
        <li><Link className="font-bold text-brand underline underline-offset-4" href="/amsterdam">Amsterdam explorer</Link></li>
        <li><Link className="font-bold text-brand underline underline-offset-4" href="/research">Research</Link></li>
      </ul>
    </div>
  );
}
