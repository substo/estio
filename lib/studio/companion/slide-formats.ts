interface SlideFormat {
  id: string;
  resolution: number;
  bytes: number | null;
  codecRank: number;
  sdr: boolean;
  fps: number;
}

const positive = (value: unknown) =>
  typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;

/** Prefer the highest practical resolution that fits. Use exact size, then the
 * extractor estimate, then total bitrate in kilobits per second. */
export function slideFormats(formats: unknown, duration: number, maxBytes: number): SlideFormat[] {
  if (!Array.isArray(formats)) return [];
  const candidates: SlideFormat[] = [];
  for (const format of formats) {
    if (!format || typeof format !== "object") continue;
    const { format_id: id, vcodec, ext, has_drm: drm } = format;
    const width = positive(format.width);
    const height = positive(format.height);
    if (typeof id !== "string" || !/^[\w.-]{1,60}$/.test(id) || typeof vcodec !== "string"
      || vcodec === "none" || !["mp4", "webm", "mkv"].includes(ext) || drm === true || !height) continue;
    const resolution = Math.min(width ?? height, height);
    const bitrate = positive(format.tbr);
    const bytes = positive(format.filesize) ?? positive(format.filesize_approx)
      ?? (bitrate !== null && duration > 0 ? bitrate * 125 * duration : null);
    if (bytes !== null && bytes > maxBytes) continue;
    candidates.push({ id, resolution, bytes, sdr: format.dynamic_range === "SDR" || !format.dynamic_range,
      codecRank: vcodec.startsWith("avc") ? 0 : /^(hev|hvc)/.test(vcodec) ? 1 : 2,
      fps: positive(format.fps) ?? 30 });
  }
  candidates.sort((a, b) =>
    Number(a.resolution > 2160) - Number(b.resolution > 2160)
    || Number(a.resolution < 1080) - Number(b.resolution < 1080)
    || Number(a.bytes === null) - Number(b.bytes === null)
    || (a.resolution > 2160 && b.resolution > 2160 ? a.resolution - b.resolution : b.resolution - a.resolution)
    || Number(b.sdr) - Number(a.sdr)
    || a.codecRank - b.codecRank
    || Math.abs(a.fps - 30) - Math.abs(b.fps - 30)
    || (a.bytes ?? 0) - (b.bytes ?? 0));
  return candidates.filter(({ id }, index) => candidates.findIndex(format => format.id === id) === index);
}
