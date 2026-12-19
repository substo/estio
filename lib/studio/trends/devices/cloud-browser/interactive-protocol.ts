import { z } from "zod";
import { TRENDS_PLATFORMS } from "../../contract";

export const interactiveViewportKind = z.enum(["desktop", "phone"]);
export type InteractiveViewportKind = z.infer<typeof interactiveViewportKind>;
export const INTERACTIVE_VIEWPORTS = {
  desktop: { width: 900, height: 640 },
  phone: { width: 420, height: 600, isMobile: true, hasTouch: true },
} as const;
export const INTERACTIVE_MAX_FRAME = 384 * 1024;
export const INTERACTIVE_MAX_SECONDS = 600;

export const INTERACTIVE_HOME = {
  instagram: "https://www.instagram.com/",
  facebook: "https://www.facebook.com/",
  tiktok: "https://www.tiktok.com/",
  youtube: "https://www.youtube.com/",
} as const;

export const BROWSER_KEYS = ["Backspace", "Delete", "Enter", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"] as const;
export const browserInput = z.discriminatedUnion("type", [
  z.object({ type: z.literal("click"), x: z.number().int().min(0).lt(INTERACTIVE_VIEWPORTS.desktop.width), y: z.number().int().min(0).lt(INTERACTIVE_VIEWPORTS.desktop.height) }).strict(),
  z.object({ type: z.literal("scroll"), delta: z.number().int().min(-900).max(900) }).strict(),
  z.object({ type: z.literal("key"), key: z.enum(BROWSER_KEYS), shift: z.boolean().optional() }).strict(),
  z.object({ type: z.literal("character"), value: z.string().regex(/^[^\p{C}\p{Zl}\p{Zp}]$/u) }).strict(),
]);
export type BrowserInput = z.infer<typeof browserInput>;

const handle = z.string().uuid();
export const interactiveCommand = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("prepare"), grantId: handle, expectedVersion: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
    platform: z.enum(TRENDS_PLATFORMS), consent: z.literal(true), viewport: interactiveViewportKind.optional(),
  }).strict(),
  z.object({ action: z.literal("connect"), handle }).strict(),
  z.object({ action: z.literal("frame"), handle }).strict(),
  z.object({ action: z.literal("input"), handle, input: browserInput }).strict(),
  z.object({ action: z.literal("select"), handle }).strict(),
  z.object({ action: z.literal("share"), handle, publicLink: z.literal(true) }).strict(),
  z.object({ action: z.literal("stop"), handle }).strict(),
]);
export type InteractiveCommand = z.infer<typeof interactiveCommand>;

export type InteractiveReply =
  | { state: "prepared"; handle: string; leaseId: string }
  | { state: "active"; expiresAt: number; viewport: InteractiveViewportKind }
  | { state: "selected"; url: string }
  | { state: "shared" | "stopped" | "applied" };
