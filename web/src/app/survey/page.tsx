import type { Metadata } from "next";

import { SurveyPlanner } from "@/components/survey/survey-planner";

export const metadata: Metadata = {
  title: "Survey planner",
  description:
    "If you could survey only a few places, which ones would teach us the most? A simulation comparing survey strategies on real pedestrian networks.",
};

export default function SurveyPage() {
  return <SurveyPlanner />;
}
