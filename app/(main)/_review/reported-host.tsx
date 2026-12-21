"use client";
import { useReviewHost } from "@/lib/build/review-host-signals";
import { useStudioTenantHeaders } from "../studio/_components/studio-tenant-context";
import type { HostProps } from "./entry";
import { ReportedLauncher, ReportedLibrary } from "./reported";

function LibraryHost({hint,renderId}:HostProps & {renderId:string}) {
  const renderedLocationId=useStudioTenantHeaders()["X-Studio-Tenant"];
  const host=useReviewHost({path:"/studio/library",hint,renderedLocationId});
  return host ? <ReportedLibrary host={host} renderId={renderId} /> : null;
}

function LaunchHost({hint}:HostProps) {
  const host=useReviewHost({path:"/dearbuild",hint});
  return host ? <ReportedLauncher host={host} /> : null;
}

export default function ReportedHost({hint,path,renderId}:HostProps & {
  path:"/dearbuild"|"/studio/library"; renderId?:string;
}) {
  if (path==="/dearbuild") return renderId ? null : <LaunchHost hint={hint} />;
  return renderId ? <LibraryHost hint={hint} renderId={renderId} /> : null;
}
