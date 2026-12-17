"use client"

import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card"
import { cn } from "@/lib/utils"
import { createContext, useContext } from "react"

const SourceContext = createContext<{
  href: string
  domain: string
  onSelect?: () => void
  icon?: React.ReactNode
  kindLabel?: string
} | null>(null)

function useSourceContext() {
  const ctx = useContext(SourceContext)
  if (!ctx) throw new Error("Source.* must be used inside <Source>")
  return ctx
}

export type SourceProps = {
  href?: string
  onSelect?: () => void
  icon?: React.ReactNode
  kindLabel?: string
  children: React.ReactNode
}

export function Source({ href = "#", onSelect, icon, kindLabel, children }: SourceProps) {
  let domain = ""
  try {
    domain = new URL(href).hostname
  } catch {
    domain = href.split("/").pop() || href
  }

  return (
    <SourceContext.Provider value={{ href, domain, onSelect, icon, kindLabel }}>
      <HoverCard openDelay={150} closeDelay={0}>
        {children}
      </HoverCard>
    </SourceContext.Provider>
  )
}

export type SourceTriggerProps = {
  label?: string | number
  className?: string
}

export function SourceTrigger({ label, className }: SourceTriggerProps) {
  const { href, domain, onSelect, icon } = useSourceContext()
  const labelToShow = label ?? domain.replace("www.", "")
  const triggerClasses = cn(
    "bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground inline-flex h-6 max-w-52 items-center gap-1.5 overflow-hidden rounded-full border border-border/70 px-2.5 py-0 text-[11px] no-underline transition-colors duration-150",
    className
  )

  return (
    <HoverCardTrigger asChild>
      {onSelect ? (
        <button type="button" onClick={onSelect} className={triggerClasses}>
          {icon ? <span className="shrink-0">{icon}</span> : null}
          <span className="truncate tabular-nums font-medium">{labelToShow}</span>
        </button>
      ) : (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={triggerClasses}
        >
          {icon ? <span className="shrink-0">{icon}</span> : null}
          <span className="truncate tabular-nums font-medium">{labelToShow}</span>
        </a>
      )}
    </HoverCardTrigger>
  )
}

export type SourceContentProps = {
  title: string
  description?: string
  className?: string
}

export function SourceContent({
  title,
  description,
  className,
}: SourceContentProps) {
  const { href, domain, onSelect, icon, kindLabel } = useSourceContext()
  const inner = (
    <div className="flex flex-col gap-1.5 p-3 text-left">
      <div className="flex items-center gap-1.5 text-xs font-medium text-primary">
        {icon ? <span className="shrink-0">{icon}</span> : null}
        <span className="truncate">{kindLabel ?? domain.replace("www.", "")}</span>
      </div>
      <div className="line-clamp-2 text-xs font-medium text-foreground">{title}</div>
      {description ? (
        <div className="line-clamp-3 text-xs text-muted-foreground">
          &ldquo;{description}&rdquo;
        </div>
      ) : null}
    </div>
  )

  return (
    <HoverCardContent className={cn("w-80 p-0 shadow-xs", className)}>
      {onSelect ? (
        <button
          type="button"
          onClick={onSelect}
          className="w-full cursor-pointer text-left hover:bg-muted/40"
        >
          {inner}
        </button>
      ) : (
        <a
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="block hover:bg-muted/40"
        >
          {inner}
        </a>
      )}
    </HoverCardContent>
  )
}
