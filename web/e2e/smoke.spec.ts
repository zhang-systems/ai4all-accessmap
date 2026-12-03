import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

import regionsIndex from "../public/data/regions/index.json" with { type: "json" };

/** Fail on uncaught errors; ignore third-party basemap style warnings. */
function trackErrors(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => {
    if (m.type() === "error" && !/openfreemap|tiles|Failed to load resource/i.test(m.text())) errors.push(m.text());
  });
  return errors;
}

async function expectNoSeriousA11yViolations(page: Page) {
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    // MapLibre's canvas and attribution controls are third-party widgets.
    .exclude(".maplibregl-ctrl")
    .analyze();
  const serious = results.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
  expect(serious.map((v) => `${v.id}: ${v.help} (${v.nodes.length})`)).toEqual([]);
}

const TRIP = "/?dir=1&from=-122.32233,47.62294&fn=Capitol%20Hill%20Branch%20Library&to=-122.32226,47.60861&tn=Swedish%20First%20Hill";

test("the map opens ready to search, and a search opens a place", async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto("/");
  const search = page.getByRole("combobox", { name: "Search AccessMap" });
  await expect(search).toBeVisible();
  await expect(page.getByRole("heading", { name: "Find your way around, step by step" })).toBeVisible();
  await search.fill("tenement muse");
  const option = page.getByRole("option", { name: /Tenement Museum/ }).first();
  await expect(option).toBeVisible({ timeout: 30_000 });
  await search.press("ArrowDown");
  await search.press("Enter");
  await expect(page.getByRole("heading", { level: 2, name: /Tenement Museum/ })).toBeVisible();
  await expect(page).toHaveURL(/[?&]p=-73\.99/);
  await expect(page.getByRole("heading", { name: "Around here" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/\d+ crossings/)).toBeVisible();
  if (!isMobile) await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("old explorer links open the same place on the map", async ({ page }) => {
  await page.goto("/explore?region=nyc-lower-east-side&at=-73.99003,40.71878&r=300&dest=tenement-museum");
  await expect(page).toHaveURL(/^[^?]*\/\?.*p=-73\.99003,40\.71878/, { timeout: 30_000 });
  await expect(page.getByRole("heading", { level: 2, name: "Lower East Side Tenement Museum" })).toBeVisible({ timeout: 30_000 });
});

test("directions compare paths for the person's own needs", async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto(TRIP);
  const paths = page.getByRole("radiogroup", { name: "Paths" });
  await expect(paths).toBeVisible({ timeout: 60_000 });
  expect(await paths.getByRole("radio").count()).toBeGreaterThan(1);
  await expect(page.getByText(/not turn-by-turn directions/)).toBeVisible();
  await paths.getByRole("radio").nth(1).click();
  await expect(paths.getByRole("radio").nth(1)).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("region", { name: "About the chosen path" })).toBeVisible();

  await page.getByRole("button", { name: /Your needs/ }).click();
  const dialog = page.getByRole("dialog", { name: "Your needs" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Just the shortest walk" }).click();
  await dialog.getByRole("button", { name: "Done" }).click();
  await expect(page.getByRole("button", { name: /Your needs.*shortest walk/ })).toBeVisible();
  await expect(paths.getByText("Best fit for your settings")).toBeVisible({ timeout: 60_000 });

  // Preferences stay on this device.
  await page.reload();
  await expect(page.getByRole("button", { name: /Your needs.*shortest walk/ })).toBeVisible({ timeout: 30_000 });
  if (!isMobile) await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("nearby search lists places with their mapped access and opens one", async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto("/?c=-122.32050,47.61550,15.50");
  await page.getByRole("group", { name: "Find nearby" }).getByRole("button", { name: "Food & coffee" }).click();
  await expect(page.getByRole("heading", { name: "Food & coffee nearby" })).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveURL(/cat=food/);
  const first = page.getByRole("listitem").getByRole("button").first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  const name = (await first.locator("span.truncate").first().textContent())?.trim() ?? "";
  await first.click();
  await expect(page.getByRole("heading", { level: 2, name })).toBeVisible();
  await expect(page).toHaveURL(/[?&]p=/);
  if (!isMobile) await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("the Back button closes panels one at a time", async ({ page }) => {
  await page.goto("/?c=-122.32050,47.61550,15.50");
  await page.getByRole("group", { name: "Find nearby" }).getByRole("button", { name: "Food & coffee" }).click();
  await expect(page.getByRole("heading", { name: "Food & coffee nearby" })).toBeVisible({ timeout: 30_000 });
  const first = page.getByRole("listitem").getByRole("button").first();
  await expect(first).toBeVisible({ timeout: 30_000 });
  await first.click();
  await expect(page).toHaveURL(/[?&]p=/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Food & coffee nearby" })).toBeVisible();
  await expect(page).not.toHaveURL(/[?&]p=/);
  await page.goBack();
  await expect(page.getByRole("heading", { name: "Find your way around, step by step" })).toBeVisible();
});

test("a saved place appears on the home panel and in search", async ({ page }) => {
  await page.goto("/?c=-122.32233,47.62294,16.60&p=-122.32233,47.62294&pn=Capitol%20Hill%20Branch%20Library");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("button", { name: "Saved", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Close place" }).click();
  await expect(page.getByRole("heading", { name: "Saved places" })).toBeVisible();
  await page.getByRole("combobox", { name: "Search AccessMap" }).click();
  await expect(page.getByRole("option", { name: /Capitol Hill Branch Library/ }).first()).toBeVisible();
});

test("old journey links open directions", async ({ page }) => {
  await page.goto("/journey?preset=dc-metro-convention");
  await expect(page).toHaveURL(/dir=1.*from=-77\.02862/, { timeout: 30_000 });
  await expect(page.getByRole("radiogroup", { name: "Paths" })).toBeVisible({ timeout: 60_000 });
});

test("places outside the detailed areas say so and offer OpenStreetMap", async ({ page }) => {
  await page.goto("/?p=2.35222,48.85661&pn=Paris");
  await expect(page.getByRole("heading", { level: 2, name: "Paris" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(/Outside AccessMap's detailed areas/)).toBeVisible();
  await expect(page.getByRole("button", { name: /Show OpenStreetMap details/ })).toBeVisible();
});

test("map details: weak links and evidence status explain themselves", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/?region=seattle-capitol-hill&layers=paths,weak&sel=weak:0");
  await expect(page.getByText(/^Critical link/).first()).toBeVisible({ timeout: 30_000 });
  // The key fact is visible at once; the evidence behind it is one tap away.
  await expect(page.getByText("Step-free network behind it").first()).toBeVisible();
  await page.goto("/?region=seattle-capitol-hill&layers=paths,evidence&sel=evidence:30");
  await expect(page.getByRole("heading", { level: 2 })).toBeVisible({ timeout: 30_000 });
  await page.getByText("Sources and evidence").click();
  await expect(page.getByText("Decision rule", { exact: true }).last()).toBeVisible();
  expect(errors).toEqual([]);
});

test("the menu leads to tools and documentation", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  await expect(menu.getByRole("link", { name: /Plan a sidewalk survey/ })).toBeVisible();
  await menu.getByRole("link", { name: "How AccessMap works" }).click();
  await expect(page).toHaveURL(/\/methodology/);
});

test("coverage page shows every region with its gaps", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/coverage");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("missing");
  await expect(page.getByRole("article")).toHaveCount(regionsIndex.regions.length);
  await expect(page.getByRole("img", { name: /OSM documentation index.*Seattle/ })).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("neighbourhood comparison shows districts with intervals", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/divide");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("neighbourhood");
  const table = page.getByRole("table");
  await expect(table.getByRole("row")).toHaveCount(14);
  await page.getByRole("radio", { name: "Corners without a curb ramp" }).click();
  await expect(page.getByText(/Corners without a curb ramp:/)).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("survey planner simulates a budget against random choice", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/survey?region=seattle-capitol-hill");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("check first");
  const result = page.locator("[aria-live=polite]").filter({ hasText: "held-out sample trips" });
  await expect(result).toContainText("places", { timeout: 30_000 });
  await page.getByLabel(/Survey budget/).fill("5");
  await expect(result).toContainText("surveying 5 places");
  await expect(page.getByRole("list").filter({ hasText: "1." }).first()).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("methodology renders sources, experiments and the research archive", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/methodology");
  await expect(page.getByRole("heading", { level: 1 })).toContainText("How AccessMap knows");
  await expect(page.getByRole("heading", { name: /X1 · How far do independent sources agree/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /X2 · Can open street data predict/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /X3 · Could AccessMap estimate kerbs/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /How sure are we\? Evidence status/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Trade-offs and weak links/ })).toBeVisible();
  await expect(page.getByRole("heading", { name: /Survey planning \(simulation\)/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Amsterdam PMR explorer/ })).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("explorer: presets change counts, table selects a segment, URL is shareable", async ({ page, isMobile }) => {
  const errors = trackErrors(page);
  await page.goto("/amsterdam");
  await expect(page.getByRole("heading", { name: "Amsterdam sidewalk network" })).toBeVisible();
  await expect(page.getByText(/Insufficient data\s*1,923/)).toBeVisible();

  await page.getByRole("radio", { name: /AccessMap v1 rule/ }).check();
  await expect(page.getByText(/Insufficient data\s*2 \(/)).toBeVisible();
  await expect(page).toHaveURL(/uc=1/);

  await page.getByRole("tab", { name: /Table/ }).click();
  await page.getByRole("table").getByRole("button", { name: /^#\d+$/ }).first().click();
  await expect(page.locator("#seg-title")).toBeVisible();
  await expect(page).toHaveURL(/seg=\d+/);
  if (!isMobile) await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("explorer restores state from a shared link", async ({ page }) => {
  await page.goto("/amsterdam?w=1.2&c=0.04&seg=50426");
  await expect(page.locator("#seg-title")).toBeVisible();
  await expect(page.getByLabel("Minimum clear width")).toHaveValue("1.2");
});

test("checker updates the result as inputs change", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/check");
  await page.getByLabel("Obstacle-free width").selectOption({ label: "Over 1.6 m" });
  await page.getByLabel("Maximum curb height at the crossing").selectOption({ label: "4 cm" });
  await expect(page.getByText("Meets criteria").first()).toBeVisible();
  await page.getByLabel("Maximum curb height at the crossing").selectOption({ label: "8 cm" });
  await expect(page.getByText("Curb: fails criteria.")).toBeVisible();
  await page.getByLabel("Maximum curb height at the crossing").selectOption({ label: "Not recorded" });
  await expect(page.getByText("Curb: insufficient data.")).toBeVisible();
  await expect(page.getByText(/P\(accessible\)/)).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("address search classifies matches and flags uncovered addresses", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/addresses");
  const box = page.getByRole("searchbox");
  await box.fill("4210 Southwest 167th Avenue, Beaverton, OR 97007, USA");
  await expect(page.getByText("Exact match").first()).toBeVisible();
  await box.fill("4212 Southwest 167th Avenue Beaverton");
  await expect(page.getByText("This address is probably not in the dataset")).toBeVisible();
  await expect(page.getByText("Same street, different house number").first()).toBeVisible();
  await page.getByRole("button", { name: /4210 Southwest 167th Avenue/ }).click();
  await expect(page.getByRole("heading", { name: /4210 Southwest 167th Avenue/ })).toBeVisible();
  await expect(page).toHaveURL(/id=0/);
  expect(errors).toEqual([]);
});

test("research page renders generated results", async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto("/research");
  await expect(page.getByRole("heading", { name: "Key findings" })).toBeVisible();
  await expect(page.getByText("H1 · Original Random Forest, reproduced (80/20 split)")).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  expect(errors).toEqual([]);
});

test("about and 404 pages", async ({ page }) => {
  await page.goto("/about");
  await expect(page.getByText(/AI4ALL Ignite Group 13A/).first()).toBeVisible();
  await expectNoSeriousA11yViolations(page);
  const res = await page.goto("/does-not-exist");
  expect(res?.status()).toBe(404);
  await expect(page.getByRole("heading", { name: "This page isn't on the map" })).toBeVisible();
});
