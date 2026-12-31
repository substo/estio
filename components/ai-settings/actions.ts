"use server";
import { revalidatePath } from "next/cache";
import { readSpendingLimits } from "@/lib/studio/ai-settings-policy";
import { saveStudioAiBudget, StudioAiSettingsError } from "@/lib/studio/ai-settings";

type State = { error?: string; saved?: string };
const failure = (error: unknown, fallback: string): State => ({ error: error instanceof StudioAiSettingsError ? error.message : fallback });

export async function saveBudgetAction(locationId: string, _previous: State, form: FormData): Promise<State> {
  let limits: ReturnType<typeof readSpendingLimits>;
  try { limits = readSpendingLimits(form); } catch (error) { return { error: (error as Error).message }; }
  try { await saveStudioAiBudget(locationId, limits); }
  catch (error) { return failure(error, "Could not save the budget. Check your access and try again."); }
  revalidatePath("/settings/ai");
  return { saved: "Budget saved." };
}
