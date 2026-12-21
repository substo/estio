"use client";

import { useState, useRef } from "react";
import { FormButton } from "@/components/form";
import { findMemberships } from "../find-memberships";

export function MemberLookup({ edition }: { edition?: "estio" | "substo" }) {
  const [result,setResult] = useState<Awaited<ReturnType<typeof findMemberships>> | {error:string}>();
  const [pending,setPending] = useState(false);
  const sequence = useRef(0);
  function reset() {
    sequence.current++;
    setPending(false);
    setResult(undefined);
  }
  return <details className="fm-member-lookup" onToggle={event => {
    if (!event.currentTarget.open) {
      reset();
      event.currentTarget.querySelector("form")?.reset();
    }
  }}>
    <summary className="cursor-pointer text-sm font-medium">Find locations by member email</summary>
    <form method="post" className="mt-2 flex flex-wrap gap-2" onSubmit={async event => {
      event.preventDefault();
      const email = new FormData(event.currentTarget).get("email");
      if (typeof email !== "string" || pending) return;
      const request = ++sequence.current;
      setPending(true);
      setResult(undefined);
      try {
        const response = await findMemberships(email, edition ?? "all");
        if (sequence.current === request) setResult(response);
      } catch {
        if (sequence.current === request) setResult({ error: "Could not check membership. Try again." });
      } finally {
        if (sequence.current === request) setPending(false);
      }
    }}>
      <input className="fm-field min-w-0 flex-[1_1_14rem]" type="email" name="email" maxLength={254}
        aria-label="Member email" placeholder="Member email" required autoComplete="off" onChange={reset} />
      <FormButton type="submit" disabled={pending}>Find membership</FormButton>
    </form>
    <div role="status" className="mt-2 text-sm">
      {pending && "Checking memberships…"}
      {result && ("error" in result ? result.error : <>
        {!result.matches.length && "No matching membership in the selected editions."}
        {result.partial && "Showing the first 50 results. Filter by edition to narrow the search."}
        <ul>{result.matches.map(location => <li key={location.id}>
          <a className="block py-2 underline [overflow-wrap:anywhere]"
            href={`/admin/platform?edition=${location.authRealm}&location=${encodeURIComponent(location.id)}`}>
            {location.name || "Unnamed location"} · {location.authRealm === "estio" ? "Estio" : "Substo"}
          </a>
        </li>)}</ul>
      </>)}
    </div>
  </details>;
}
