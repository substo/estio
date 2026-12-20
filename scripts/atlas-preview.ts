import { AtlasPreviewError, previewAtlasInventory } from "../lib/build/atlas-preview";

const maxInputBytes = 8 * 1024 * 1024;

function fail(error: string) {
  process.exitCode = 1;
  process.stdout.write(JSON.stringify({ error }) + "\n");
}

async function main() {
  if (process.argv.length !== 2) return fail("unexpected-arguments");

  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    if (bytes > maxInputBytes) return fail("input-too-large");
    chunks.push(chunk);
  }

  let input: unknown;
  try {
    input = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks, bytes)));
  } catch {
    return fail("invalid-json");
  }

  const result = previewAtlasInventory(input);
  process.stdout.write(JSON.stringify(result, null, 2) + "\n");
}

main().catch(error => fail(error instanceof AtlasPreviewError ? error.code : "preview-failed"));
