import { webcrypto } from "node:crypto";

export type PollPosition = { at: number; id: string; through: number };
type Positions = { active?: PollPosition; background?: PollPosition };

// One non-exportable encryption key for this server instance. No queue data or
// worker positions live here. Restarting the instance simply restarts the scan.
const key = webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
// Encode IDs separately to bound JSON escaping. Two 130-byte IDs and four
// millisecond timestamps fit. Pad even an empty queue to the same size.
const size = 512;

export function talkPollCursor(projectId: string, workerId: string) {
  const additionalData = Buffer.from(JSON.stringify(["talk-poll-v1", projectId, workerId]));
  return {
    async read(cursor?: string): Promise<Positions> {
      if (!cursor) return {};
      const bytes = Buffer.from(cursor, "base64url");
      if (bytes.length !== 12 + size + 16 || bytes.toString("base64url") !== cursor) return {};
      try {
        const clear = await webcrypto.subtle.decrypt(
          { name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData }, await key, bytes.subarray(12));
        return JSON.parse(Buffer.from(clear).toString(), (name, value) =>
          name === "id" ? Buffer.from(value, "base64url").toString() : value);
      } catch {
        // Old instance, different binding or damaged token. A cursor grants no access.
        return {};
      }
    },
    async write(positions: Positions) {
      const iv = webcrypto.getRandomValues(new Uint8Array(12));
      const data = Buffer.from(JSON.stringify(positions, (name, value) =>
        name === "id" ? Buffer.from(value).toString("base64url") : value));
      const clear = Buffer.concat([data, Buffer.alloc(size - data.length, " ")]);
      const sealed = await webcrypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData }, await key, clear);
      return Buffer.concat([iv, Buffer.from(sealed)]).toString("base64url");
    },
  };
}
