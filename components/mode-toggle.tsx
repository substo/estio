"use client"

import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "next-themes";

import { FormButton } from "@/components/form/button";
import { Skeleton } from "./ui/skeleton";

/** Light and dark switch. It names the mode it will switch to and shows no state of its own beyond the icon. */
export default function ModeToggle() {
    const { resolvedTheme, setTheme } = useTheme();
    const [mounted, setMounted] = useState(false);

    // After mounting, we have access to the theme
    useEffect(() => setMounted(true), []);

    if (!mounted) {
       return (
        <Skeleton className="w-10 h-10 rounded-full"/>
       )
    }

    const dark = resolvedTheme === "dark";
    return (
        <FormButton
            variant="ghost"
            size="icon"
            aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}
            onClick={() => setTheme(dark ? "light" : "dark")}
            icon={dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
        />
    );
}
