import type { ReactNode } from "react";
import { notFound } from "next/navigation";
import { requireSettingsContext } from "../_components/context";

/** Prospecting is an Estio real-estate feature. A Substo brand has no such settings, even by direct address. */
export default async function ProspectingSettingsLayout({ children }: { children: ReactNode }) {
    const { app } = await requireSettingsContext();
    if (app !== "estio") notFound();
    return children;
}
