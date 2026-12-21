import { reportedDocument } from "@/lib/build/reported-runtime";
import { getStudioAccess } from "@/lib/studio/access";
export const dynamic = "force-dynamic";
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string>>}) {
  const path="FIXTURE_PATH" as "/dearbuild"|"/studio/library";
  const query=await searchParams;
  if(path==="/dearbuild") {
    const entry=await reportedDocument({path,searchParams:query});
    return <main>{entry?"eligible-home":"ordinary-home"}</main>;
  }
  const locationId="private-location";
  const access=await getStudioAccess(locationId);
  const entry=access && await reportedDocument({path,view:"sources",locationId,access,searchParams:query});
  return <main data-render={entry && "renderId" in entry ? entry.renderId:undefined}>Library</main>;
}
