/**
 * Shareable explorer state <-> URL query string. Parsing is defensive:
 * anything malformed falls back to defaults rather than throwing.
 */
import { DEFAULT_CRITERIA, type Criteria, type Status, type WidthEvidence } from "./criteria";

export interface ExplorerState {
  criteria: Criteria;
  district: 0 | 1 | null;
  statuses: Status[];
  pathTypes: number[];
  colorBy: "status" | "evidence" | "change";
  selected: number | null;
}

export const DEFAULT_STATE: ExplorerState = {
  criteria: DEFAULT_CRITERIA,
  district: null,
  statuses: ["meets", "fails", "unknown"],
  pathTypes: [],
  colorBy: "status",
  selected: null,
};

const EVIDENCE: WidthEvidence[] = ["any", "exclude_imputed", "measured_only"];
const STATUSES: Status[] = ["meets", "fails", "unknown"];

function num(v: string | null, lo: number, hi: number): number | null {
  if (v === null || v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= lo && n <= hi ? n : null;
}

export function parseState(search: string): ExplorerState {
  const q = new URLSearchParams(search);
  const minWidthM = num(q.get("w"), 0, 5) ?? DEFAULT_STATE.criteria.minWidthM;
  const maxCurbM = num(q.get("c"), 0, 0.5) ?? DEFAULT_STATE.criteria.maxCurbM;
  const uc = q.get("uc");
  const ev = q.get("ev") as WidthEvidence | null;
  const d = num(q.get("d"), 0, 1);
  const statuses = (q.get("s") ?? "")
    .split(",")
    .filter((s): s is Status => (STATUSES as string[]).includes(s));
  const pathTypes = (q.get("p") ?? "")
    .split(",")
    .map((s) => num(s, 0, 9))
    .filter((n): n is number => n !== null && Number.isInteger(n));
  const seg = num(q.get("seg"), 0, 1e7);
  return {
    criteria: {
      minWidthM,
      maxCurbM,
      unknownCurbPasses: uc === "1" ? true : uc === "0" ? false : DEFAULT_STATE.criteria.unknownCurbPasses,
      widthEvidence: ev && EVIDENCE.includes(ev) ? ev : DEFAULT_STATE.criteria.widthEvidence,
    },
    district: d === 0 || d === 1 ? d : null,
    statuses: statuses.length ? statuses : DEFAULT_STATE.statuses,
    pathTypes,
    colorBy: q.get("view") === "evidence" ? "evidence" : q.get("view") === "change" ? "change" : "status",
    selected: seg !== null && Number.isInteger(seg) ? seg : null,
  };
}

export function serializeState(s: ExplorerState): string {
  const q = new URLSearchParams();
  const d = DEFAULT_STATE;
  if (s.criteria.minWidthM !== d.criteria.minWidthM) q.set("w", String(s.criteria.minWidthM));
  if (s.criteria.maxCurbM !== d.criteria.maxCurbM) q.set("c", String(s.criteria.maxCurbM));
  if (s.criteria.unknownCurbPasses !== d.criteria.unknownCurbPasses)
    q.set("uc", s.criteria.unknownCurbPasses ? "1" : "0");
  if (s.criteria.widthEvidence !== d.criteria.widthEvidence) q.set("ev", s.criteria.widthEvidence);
  if (s.district !== null) q.set("d", String(s.district));
  if (s.statuses.length !== STATUSES.length) q.set("s", s.statuses.join(","));
  if (s.pathTypes.length) q.set("p", s.pathTypes.join(","));
  if (s.colorBy !== "status") q.set("view", s.colorBy);
  if (s.selected !== null) q.set("seg", String(s.selected));
  const str = q.toString();
  return str ? `?${str}` : "";
}
