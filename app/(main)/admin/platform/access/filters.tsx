"use client";
import type { ReactNode } from "react";

export function Filters({ children }: { children: ReactNode }) {
  return (
    <form
      role="search"
      className="flex flex-wrap gap-2"
      onChange={(event) => {
        if (event.target instanceof HTMLSelectElement)
          event.currentTarget.requestSubmit();
      }}
    >
      {children}
    </form>
  );
}
