import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-auto border-t border-rule bg-sunken/60">
      <div className="mx-auto grid max-w-[1280px] gap-8 px-4 py-10 text-sm text-ink-2 sm:px-6 md:grid-cols-[2fr_1fr_1fr]">
        <div className="space-y-2">
          <p className="font-bold text-ink">AccessMap</p>
          <p className="max-w-prose">
            Started by AI4ALL Ignite Group 13A (Zheng Zhang, Zaina Nadeem, Laxmi Pesara, Ashton
            Moraes, Amen Bush), Summer 2026. Version 2.0 is an independent continuation by Amen Bush.
          </p>
          <p className="max-w-prose text-ink-3">
            AccessMap describes data. It is not a navigation aid and does not certify that any place
            is safe or accessible.
          </p>
        </div>
        <div className="space-y-2">
          <p className="font-bold text-ink">Data</p>
          <ul className="space-y-1">
            <li>
              ©{" "}
              <a className="underline underline-offset-2" href="https://www.openstreetmap.org/copyright">
                OpenStreetMap
              </a>{" "}
              contributors (ODbL)
            </li>
            <li>Project Sidewalk, University of Washington (CC0)</li>
            <li>City of Seattle SDOT · DC GIS (CC BY 4.0) · NYC DOT (NYC Open Data)</li>
            <li>Elevation: USGS 3DEP · AHN (PDOK) · AWS Terrain Tiles</li>
            <li>
              Amsterdam PMR network: Amsterdam Intelligence,{" "}
              <a className="underline underline-offset-2" href="https://creativecommons.org/licenses/by-nc-sa/4.0/">
                CC BY-NC-SA 4.0
              </a>
            </li>
            <li>US addresses: CrowdFlower Data for Everyone (CC0)</li>
          </ul>
        </div>
        <div className="space-y-2">
          <p className="font-bold text-ink">Project</p>
          <ul className="space-y-1">
            <li>
              <Link className="underline underline-offset-2" href="/methodology">
                Methodology &amp; findings
              </Link>
            </li>
            <li>
              <Link className="underline underline-offset-2" href="/methodology#archive">
                Research archive (v1)
              </Link>
            </li>
            <li>
              <Link className="underline underline-offset-2" href="/about">
                Credits &amp; licences
              </Link>
            </li>
            <li>
              <a className="underline underline-offset-2" href="https://github.com/amen2x/ai4all-accessmap">
                Source on GitHub
              </a>
            </li>
          </ul>
        </div>
      </div>
    </footer>
  );
}
