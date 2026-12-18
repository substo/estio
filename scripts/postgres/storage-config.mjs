export function readConfig() {
  const env = process.env;
  const account = env.STUDIO_R2_ACCOUNT_ID?.trim();
  const defaultEndpoint = /^[a-f0-9]{32}$/.test(account ?? "") ? `https://${account}.r2.cloudflarestorage.com` : "";
  const endpoint = new URL(env.STUDIO_R2_ENDPOINT?.trim() || defaultEndpoint);
  const bucket = env.STUDIO_R2_BUCKET_NAME?.trim();
  const accessKeyId = env.STUDIO_R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = env.STUDIO_R2_SECRET_ACCESS_KEY?.trim();
  if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password ||
      !bucket || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket) || !accessKeyId || !secretAccessKey) {
    throw new Error("Invalid Studio R2 configuration");
  }
  return { bucket, endpoint: endpoint.href, credentials: { accessKeyId, secretAccessKey } };
}
