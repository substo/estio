import type { Worker } from "bullmq";
import { initWhatsAppLidResolveWorker } from "./whatsapp-lid-resolve";
import { initWhatsAppOutboundWorker } from "./whatsapp-outbound";
import { initSmsRelayOutboxWorker } from "./sms-relay-outbox";
import { initPasteLeadPropertyImportWorker } from "./paste-lead-property-import";
import { initContactClassificationWorker } from "./contact-classification";
import { trackQueue } from "../ops/process-diagnostics";

export async function startCrmConsumers(dedicated: boolean) {
  const queues = {
    lid: initWhatsAppLidResolveWorker,
    whatsapp: initWhatsAppOutboundWorker,
    sms: initSmsRelayOutboxWorker,
    property: initPasteLeadPropertyImportWorker,
    contacts: initContactClassificationWorker,
  };
  const workers: Worker[] = [];
  for (const [name, init] of Object.entries(queues)) {
    try {
      const worker: Worker = await init();
      if (!worker) throw Error("Invalid CRM process role");
      worker.on("error", () => console.error("Error: CRM queue connection failed", name));
      if (dedicated) {
        trackQueue(name, worker);
        workers.push(worker);
      }
    } catch (error) {
      if (dedicated) throw error;
      console.error("Error: Local queue startup failed", name);
    }
  }
  if (dedicated) {
    await Promise.all(workers.map((worker) => worker.waitUntilReady()));
    // The PM2 entrypoint loads this Next bundle just like the scraper. No extra Next exports.
    Object.defineProperty(globalThis, Symbol.for("estio.crmWorkers"), { value: workers });
  }
}
