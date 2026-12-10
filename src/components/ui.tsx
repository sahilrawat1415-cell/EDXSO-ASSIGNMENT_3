"use client";

import clsx, { type ClassValue } from "clsx";
import { X } from "lucide-react";
import { twMerge } from "tailwind-merge";
import { memo, useEffect, useId, type ButtonHTMLAttributes, type ReactNode } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export const cn = (...classes: ClassValue[]) => twMerge(clsx(classes));

// ── Avatars ─────────────────────────────────────────────────────────────

export function Mascot({ color, size = 40, className, asleep = false }: { color: string; size?: number; className?: string; asleep?: boolean }) {
  const light = isLight(color);
  const face = light ? "#0A0A0A" : "#FAFAFA";
  return (
    <svg width={size} height={size} viewBox="0 0 40 40" aria-hidden className={className}>
      <circle cx="20" cy="20" r="17.5" fill={color} />
      {asleep ? (
        <g stroke={face} strokeWidth="1.8" strokeLinecap="round" fill="none">
          <path d="M13 18.5c1 .9 2 .9 3 0" />
          <path d="M24 18.5c1 .9 2 .9 3 0" />
        </g>
      ) : (
        <g className="mascot-eyes">
          <circle cx="15" cy="17.5" r="2.1" fill={face} />
          <circle cx="25" cy="17.5" r="2.1" fill={face} />
        </g>
      )}
      <path d="M16 24.5c1.3 1.3 2.6 1.8 4 1.8s2.7-.5 4-1.8" stroke={face} strokeWidth="1.8" strokeLinecap="round" fill="none" />
    </svg>
  );
}

function isLight(hex: string): boolean {
  const m = hex.replace("#", "").match(/^([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i);
  if (!m) return false;
  const [r, g, b] = m.slice(1).map((x) => parseInt(x, 16));
  return 0.299 * r + 0.587 * g + 0.114 * b > 175;
}

function BusyDot() {
  return <span className="absolute right-0 bottom-0 h-3 w-3 rounded-full border-2 border-side bg-ok" title="Working" />;
}

export function BotAvatar({ bot, size = 40, busy = false }: { bot: { color: string; name: string }; size?: number; busy?: boolean }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <Mascot color={bot.color || "#6366F1"} size={size} />
      {busy && <BusyDot />}
    </span>
  );
}

export function RoomAvatar({ colors, size = 40, busy = false }: { colors: string[]; size?: number; busy?: boolean }) {
  const [a = "#6366F1", b = "#10B981"] = colors;
  const small = Math.round(size * 0.66);
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }}>
      <Mascot color={b} size={small} className="absolute top-0 left-0 opacity-90" />
      <Mascot color={a} size={small} className="absolute right-0 bottom-0 ring-2 ring-side rounded-full" />
      {busy && <BusyDot />}
    </span>
  );
}

// ── Genesis Controls ────────────────────────────────────────────────────

type Variant = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: "sm" | "md" | "lg" }) {
  return (
    <button
      {...props}
      className={cn(
        "inline-flex items-center justify-center gap-1.5 rounded-[6px] font-medium transition-all duration-150 cursor-pointer",
        "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/20 disabled:cursor-not-allowed disabled:opacity-45",
        size === "sm" ? "h-[32px] px-3 text-[13px]" : size === "lg" ? "h-[44px] px-5 text-[15px]" : "h-[38px] px-4 text-[14px]",
        variant === "primary" && "bg-accent text-accent-ink hover:bg-accent-hover genesis-btn-primary",
        variant === "secondary" && "bg-transparent border border-line text-ink hover:bg-hover hover:border-line-strong genesis-btn-shift",
        variant === "ghost" && "bg-transparent text-mute hover:text-ink hover:bg-hover genesis-btn-shift",
        variant === "danger" && "bg-transparent border border-danger/50 text-danger hover:bg-danger-soft genesis-btn-shift",
        className,
      )}
    />
  );
}

export function IconButton({ label, className, children, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { label: string }) {
  return (
    <button
      {...props}
      aria-label={label}
      title={label}
      className={cn(
        "inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[6px] text-mute transition-colors hover:bg-hover hover:text-ink cursor-pointer",
        "focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-accent/20 disabled:opacity-40",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function StatusChip({
  tone = "neutral",
  children,
  className,
}: {
  tone?: "neutral" | "indigo" | "green" | "amber" | "red" | "brand";
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[12px] font-medium whitespace-nowrap",
        tone === "neutral" && "bg-raised-2 text-mute",
        tone === "indigo" && "bg-accent text-accent-ink",
        tone === "green" && "bg-ok-soft text-[#047857]",
        tone === "brand" && "bg-[rgba(32,151,11,0.12)] text-brand-green",
        tone === "amber" && "bg-warn-soft text-[#B45309]",
        tone === "red" && "bg-danger-soft text-danger",
        className,
      )}
    >
      {children}
    </span>
  );
}

export function TagChip({ children, active = false, onClick }: { children: ReactNode; active?: boolean; onClick?: () => void }) {
  const cls = cn(
    "inline-flex items-center rounded-full px-3 py-1 text-[12px] font-medium transition-colors",
    active ? "bg-accent text-accent-ink" : "bg-raised-2 text-mute hover:text-ink",
    onClick && "cursor-pointer",
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cls}>
        {children}
      </button>
    );
  }
  return <span className={cls}>{children}</span>;
}

export function Toggle({
  checked,
  onChange,
  label,
  hint,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  hint?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className={clsx("flex items-start justify-between gap-4 py-2.5", disabled && "opacity-50")}>
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-[14px] font-medium text-ink">{label}</span>
        {hint && <span className="mt-0.5 block text-[12.5px] leading-snug text-mute">{hint}</span>}
      </label>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={clsx(
          "relative mt-0.5 h-[20px] w-[36px] shrink-0 rounded-full transition-colors cursor-pointer",
          checked ? "bg-accent" : "bg-[#E2E4E9]",
        )}
      >
        <span className={clsx("absolute top-[2px] left-[2px] h-4 w-4 rounded-full bg-white transition-transform", checked && "translate-x-4")} />
      </button>
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-[13px] font-medium text-mute">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[12px] leading-snug text-faint">{hint}</span>}
    </label>
  );
}

export const inputClass =
  "w-full rounded-[6px] border border-line bg-raised px-3.5 py-2.5 text-[14px] text-ink placeholder:text-faint transition-colors genesis-input";

export function Tabs<T extends string>({ value, tabs, onChange }: { value: T; tabs: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div role="tablist" className="inline-flex items-center gap-1 rounded-[8px] border border-line bg-app p-1">
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={clsx(
            "rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors cursor-pointer",
            value === t.value ? "bg-raised text-ink border border-line" : "text-mute hover:text-ink",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
}: {
  value: T;
  options: { value: T; label: string; hint?: string }[];
  onChange: (v: T) => void;
}) {
  return (
    <div role="radiogroup" className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={clsx(
            "rounded-[8px] border px-3 py-2.5 text-left transition-colors cursor-pointer",
            value === o.value ? "border-accent bg-accent-soft" : "border-line bg-raised hover:bg-hover",
          )}
        >
          <span className={clsx("block text-[13px] font-medium", value === o.value ? "text-accent" : "text-ink")}>{o.label}</span>
          {o.hint && <span className="mt-0.5 block text-[12px] leading-snug text-mute">{o.hint}</span>}
        </button>
      ))}
    </div>
  );
}

export function Drawer({ title, onClose, children, footer }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex justify-end">
      <button aria-label="Close" className="absolute inset-0 bg-[#0A0A0A]/20 backdrop-blur-[2px]" onClick={onClose} />
      <aside role="dialog" aria-modal="true" className="relative flex h-full w-full max-w-[480px] flex-col border-l border-line bg-side shadow-lg">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-5">
          <h2 className="font-display truncate text-[16px] font-bold text-ink">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <X size={17} />
          </IconButton>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">{children}</div>
        {footer && <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-line px-5 py-3.5">{footer}</footer>}
      </aside>
    </div>
  );
}

function unwrapMarkdownFence(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>\s*/gi, "")
    .replace(/```(?:markdown|md)\s*\r?\n([\s\S]*?)(?:\r?\n```|$)/gi, "$1")
    .trim();
}

/** Shared GFM Markdown renderer that strips think blocks, unwraps markdown fences, and previews generated SVG charts. */
export const MarkdownView = memo(function MarkdownView({ text, className }: { text: string; className?: string }) {
  const cleaned = unwrapMarkdownFence(text);
  const svgCharts = [...new Set(cleaned.match(/\/api\/files\/[a-zA-Z0-9._-]+\.svg/g) ?? [])].filter(
    (u) => !cleaned.includes(`](${u})`),
  );
  return (
    <div className={cn("prose-chat text-[15px]", className)}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => (
            <a href={href} target="_blank" rel="noopener noreferrer">
              {children}
            </a>
          ),
          img: ({ src, alt }) =>
            typeof src === "string" ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={src} alt={alt || "Generated chart"} className="my-3 max-w-full rounded-[8px] border border-line bg-white p-1" />
            ) : null,
        }}
      >
        {cleaned}
      </ReactMarkdown>
      {svgCharts.length > 0 && (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {svgCharts.map((url) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={url} src={url} alt="Generated visualization" className="w-full rounded-[8px] border border-line bg-white p-1" />
          ))}
        </div>
      )}
    </div>
  );
});
