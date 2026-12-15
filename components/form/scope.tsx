"use client";

import { createContext, useContext, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type FormTheme = "light" | "dark" | "system";
type FormContext = { theme: FormTheme; reduceMotion: boolean };
const Context = createContext<FormContext>({ theme: "system", reduceMotion: false });

/** The classes a portaled part (dialog, toast) needs to keep the scope's theme and motion setting. */
export function useFormScopeClass() {
  const { theme, reduceMotion } = useContext(Context);
  return cn("form-scope", theme === "light" && "form-light", theme === "dark" && "form-dark", reduceMotion && "form-reduce-motion");
}

/**
 * Wrap a page (or part of one) in Form. Inside it the shadcn theme takes Form values, Form tokens apply, and the
 * subtree can pin a theme ("system" follows the app) or switch motion off. `frame` makes it a container-query frame.
 */
export function FormScope({ theme = "system", reduceMotion = false, frame = false, className, ...props }:
  HTMLAttributes<HTMLDivElement> & { theme?: FormTheme; reduceMotion?: boolean; frame?: boolean }) {
  return <Context.Provider value={{ theme, reduceMotion }}>
    <div {...props} data-form-theme={theme} className={cn("form-scope", theme === "light" && "form-light", theme === "dark" && "form-dark",
      reduceMotion && "form-reduce-motion", frame && "fm-frame", className)} />
  </Context.Provider>;
}
