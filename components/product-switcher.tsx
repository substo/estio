"use client"

import Link from "next/link"
import { ArrowLeftRight, BriefcaseBusiness, Clapperboard, type LucideIcon } from "lucide-react"
import { cn } from "@/lib/utils"

export type ProductKey = "crm" | "studio"

/** A product is opened by a plain link or by a server action that first selects its workspace/location. */
export type ProductTarget =
  | { href: string; document?: boolean }
  | { formAction: string; fields?: Record<string, string> }
  | { action: (formData: FormData) => void | Promise<void>; fields?: Record<string, string> }

const PRODUCTS: { key: ProductKey; label: string; icon: LucideIcon }[] = [
  { key: "crm", label: "CRM", icon: BriefcaseBusiness },
  { key: "studio", label: "Studio", icon: Clapperboard },
]

/**
 * Segmented CRM/Studio switch shown under the logo. Only products with a target are
 * rendered, so a brand without CRM (or Studio) never shows a dead option; with a single
 * product the switch is hidden entirely.
 */
export function ProductSwitcher({
  active,
  targets,
  compact = false,
  className,
}: {
  active: ProductKey
  targets: Partial<Record<ProductKey, ProductTarget>>
  compact?: boolean
  className?: string
}) {
  const products = PRODUCTS.filter((product) => targets[product.key])
  if (products.length < 2) return null

  const activeLabel = products.find(({ key }) => key === active)?.label
  const options = compact ? products.filter(({ key }) => key !== active) : products

  return (
    <div
      role="group"
      aria-label="Switch product"
      className={cn("fm-segmented fm-segmented--fill", compact && "fm-segmented--compact", className)}
    >
      {options.map(({ key, label, icon: Icon }) => {
        const target = targets[key]!
        const isActive = key === active
        const classes = "fm-segment"
        const switchLabel = compact ? `Switch to ${label}` : undefined
        const destination = { "aria-label": switchLabel, title: switchLabel }
        const content = compact ? (
          <>
            <span>{activeLabel}</span>
            <ArrowLeftRight aria-hidden="true" />
          </>
        ) : (
          <>
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </>
        )
        if (isActive) {
          return <span key={key} aria-current="page" className={classes}>{content}</span>
        }
        if ("href" in target) {
          return target.document ? <a key={key} href={target.href} {...destination} className={classes}>{content}</a> : <Link key={key} href={target.href} prefetch {...destination} className={classes}>{content}</Link>
        }
        return (
          <form key={key} action={"formAction" in target ? target.formAction : target.action} method={"formAction" in target ? "post" : undefined} className="contents">
            {Object.entries(target.fields ?? {}).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            <button type="submit" {...destination} className={classes}>{content}</button>
          </form>
        )
      })}
    </div>
  )
}
