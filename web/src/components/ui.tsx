import type { Product } from "@price-tracker/shared";
import { useId, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { safeUrl } from "../lib/format";
import { formatMoney, moneyParts } from "../lib/money";

export function Notice({ tone, children }: { tone: "error" | "ok" | "info"; children: ReactNode }) {
  return <p className={`notice notice-${tone}`} role={tone === "error" ? "alert" : "status"}>{children}</p>;
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="load-error">
      <Notice tone="error">{message}</Notice>
      <button type="button" className="button" onClick={onRetry}>Try again</button>
    </div>
  );
}

type FieldProps = InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; error?: string | null };

export function Field({ label, hint, error, ...input }: FieldProps) {
  const id = useId();
  const note = error || hint;
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input id={id} aria-invalid={error ? true : undefined} aria-describedby={note ? `${id}-note` : undefined} {...input} />
      {note && <p id={`${id}-note`} className={error ? "field-error" : "field-hint"}>{note}</p>}
    </div>
  );
}

/** A price set the way a shelf label sets it: large whole units, small raised decimals. */
export function Price({ amount, currency }: { amount: number; currency: string }) {
  return (
    <span className="price">
      <span className="sr-only">{formatMoney(amount, currency)}</span>
      <span aria-hidden="true">
        {moneyParts(amount, currency).map((part, i) =>
          part.type === "fraction" ? <sup key={i}>{part.value}</sup>
          : part.type === "currency" ? <small key={i}>{part.value}</small>
          : part.type === "decimal" ? null
          : <span key={i}>{part.value}</span>,
        )}
      </span>
    </span>
  );
}

export function Change({ product: p }: { product: Product }) {
  if (p.previousPrice === null || p.previousPrice === p.currentPrice) return <p className="change">No change yet</p>;
  const down = p.currentPrice < p.previousPrice;
  return (
    <p className={`change ${down ? "change-down" : "change-up"}`}>
      <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden="true">
        <path d={down ? "M0 2h10L5 9z" : "M0 8h10L5 1z"} fill="currentColor" />
      </svg>
      {down ? "Down" : "Up"} {formatMoney(Math.abs(p.currentPrice - p.previousPrice), p.currency)}
      {" "}<span className="was">from {formatMoney(p.previousPrice, p.currency)}</span>
    </p>
  );
}

export function ProductImage({ product }: { product: Product }) {
  const [broken, setBroken] = useState(false);
  const src = safeUrl(product.imageUrl);
  return src && !broken ? (
    <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
  ) : (
    <span className="no-image">No picture</span>
  );
}
