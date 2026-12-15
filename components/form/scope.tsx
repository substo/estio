"use client";

import { createContext, useContext, type HTMLAttributes } from "react";
import { cn } from "@/lib/utils";

export type FormTheme = "light" | "dark" | "system";
type FormContext = { theme: FormTheme; reduceMotion: boolean; inScope: boolean };
const Context = createContext<FormContext>({ theme: "system", reduceMotion: false, inScope: false });

/** The classes a portaled part (dialog, toast) needs to keep the scope's theme and motion setting. */
export function useFormScopeClass() {
  const { theme, reduceMotion } = useContext(Context);
  return cn("form-scope", theme === "light" && "form-light", theme === "dark" && "form-dark", reduceMotion && "form-reduce-motion");
}

/**
 * For shadcn parts that portal to <body> (menus, popovers, sheets, tooltips). Returns the classes that give the part the
 * surrounding scope's Form variables, or undefined outside a FormScope, so a part on an unmigrated page is unchanged.
 */
export function useFormBridgeClass() {
  const { theme, reduceMotion, inScope } = useContext(Context);
  return inScope ? cn("form-bridge", theme === "light" && "form-light", theme === "dark" && "form-dark", reduceMotion && "form-reduce-motion") : undefined;
}

/**
 * Wrap a page (or part of one) in Form. Inside it the shadcn theme takes Form values, Form tokens apply, and the
 * subtree can pin a theme ("system" follows the app) or switch motion off. `frame` makes it a container-query frame.
 */
export function FormScope({ theme = "system", reduceMotion = false, frame = false, className, ...props }:
  HTMLAttributes<HTMLDivElement> & { theme?: FormTheme; reduceMotion?: boolean; frame?: boolean }) {
  return <Context.Provider value={{ theme, reduceMotion, inScope: true }}>
    <div {...props} data-form-theme={theme} className={cn("form-scope", theme === "light" && "form-light", theme === "dark" && "form-dark",
      reduceMotion && "form-reduce-motion", frame && "fm-frame", className)} />
  </Context.Provider>;
}
