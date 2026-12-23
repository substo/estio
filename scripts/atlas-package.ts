import { realpathSync } from "node:fs";
import { createHash } from "node:crypto";
import { atlasSelection, previewAtlasInventory } from "../lib/build/atlas-preview";
import { pinnedScan } from "../lib/build/worker-diagnostics";

// The operator independently pins the exported metadata bytes and local Git commit.
// This command emits a private review package only. It never opens the Atlas DB.
async function main() {
  const [, , root, head, expected]=process.argv;
  if(process.argv.length!==5 || !/^[a-f0-9]{40}$/.test(head) || !/^[a-f0-9]{64}$/.test(expected)) throw new Error();
  const chunks:Buffer[]=[];
  let size=0;
  for await(const chunk of process.stdin) {
    if((size+=chunk.length)>1024*1024) throw new Error();
    chunks.push(chunk);
  }
  const bytes=Buffer.concat(chunks);
  if(createHash("sha256").update(bytes).digest("hex")!==expected) throw new Error();
  const input=atlasSelection.parse(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes)));
  const snapshot=pinnedScan(realpathSync(root),head);
  const pkg={...input,expectedRevision:head,asOf:new Date().toISOString(),scan:{identity:input.atlas.identity,snapshot}};
  previewAtlasInventory(pkg);
  const body=JSON.stringify(pkg)+"\n";
  if(Buffer.byteLength(body)>8*1024*1024) throw new Error();
  process.stdout.write(body);
}
main().catch(()=>{
  process.stderr.write("Cannot verify the Atlas selection or pinned repository. No import ran.\n");
  process.exitCode=1;
});
