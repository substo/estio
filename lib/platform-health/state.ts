import { open, constants } from "node:fs/promises";
import type { ZodType } from "zod";
import { report } from "./report";
export const folder = "/var/lib/estio-system-health";
export async function read<T>(schema: ZodType<T>, file: string, limit = 16384): Promise<T | null> {
  try {
    const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size > limit) return null;
      const buffer = Buffer.alloc(info.size);
      if ((await handle.read(buffer)).bytesRead !== info.size) return null;
      return schema.parse(JSON.parse(buffer.toString()));
    } finally {
      await handle.close();
    }
  } catch {
    return null;
  }
}
export const loadReport = (dir = folder) => read(report, dir + "/report.json", 1024 * 1024);
