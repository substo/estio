// Enqueue paths also call init*Worker. A web request must never create a consumer.
export function crmConsumer(role = process.env.PROCESS_ROLE, production = process.env.NODE_ENV === "production") {
  return role === "crm-worker" || (!production && (!role || role === "all"));
}

export function crmConcurrency(requested: string | undefined, maximum: number) {
  const count = Number(requested ?? maximum);
  return Number.isSafeInteger(count) && count > 0 ? Math.min(count, maximum) : 1;
}
