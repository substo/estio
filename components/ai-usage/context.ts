"use client";

import { createContext, useContext } from "react";
import type { HeaderAiUsage } from "@/app/(main)/admin/_actions/ai-usage";

export type AiUsageContextValue = {
  status: "loading" | "ready" | "failed" | "unavailable";
  scopeMatches: boolean;
  data?: HeaderAiUsage;
  refresh: () => void;
};

export const AiUsageContext = createContext<AiUsageContextValue>({ status: "unavailable", scopeMatches: false, refresh: () => {} });
export const useAiUsage = () => useContext(AiUsageContext);
