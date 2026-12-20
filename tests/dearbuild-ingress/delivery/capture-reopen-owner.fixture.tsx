import { useState } from "react";
import { createRoot } from "react-dom/client";
import { FormScope } from "../../../components/form";
import { savedPinSession } from "../../../app/(main)/_review/saved-pin";
import { DearBuildAccess } from "../../../app/(main)/dearbuild/access-boundary";
import { useProductMemory } from "../../../app/(main)/dearbuild/product-memory";
import { SavedComments } from "../../../app/(main)/dearbuild/saved-comments";
import { host } from "./reserved-host.fixture";

function Owner() {
  const unexpected = (): never => { throw new Error("Unexpected product action"); };
  const memory = useProductMemory(unexpected, unexpected, { open: unexpected, requireReview: unexpected, reviews: new Set() });
  const [capability] = useState(() => document.body.hasAttribute("data-review")
    ? { pins: savedPinSession(host, memory), signal: host.signal } : undefined);
  return <SavedComments session={memory} savedPin={capability} />;
}

createRoot(document.querySelector("main")!).render(<FormScope theme="light" reduceMotion>
  <DearBuildAccess current="Workspace"><Owner /></DearBuildAccess>
</FormScope>);
