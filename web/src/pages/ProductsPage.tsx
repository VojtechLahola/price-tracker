import type { Product } from "@price-tracker/shared";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router";
import { api, messageOf } from "../api";
import { Change, Field, LoadError, Notice, Price, ProductImage } from "../components/ui";
import { safeUrl } from "../lib/format";
import { deal, formatMoney, parseMoney } from "../lib/money";

export function ProductsPage() {
  const [products, setProducts] = useState<Product[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    api.products().then((res) => setProducts(res.products), (e: unknown) => setError(messageOf(e)));
  }, []);
  useEffect(load, [load]);

  return (
    <>
      <title>Products | Price Tracker</title>
      <h1>Products</h1>
      <AddProduct onAdded={(p) => setProducts((list) => [p, ...(list ?? []).filter((x) => x.id !== p.id)])} />
      {error ? <LoadError message={error} onRetry={load} />
        : products === null ? <p role="status">Loading your products…</p>
        : products.length === 0 ? <EmptyShelf />
        : <ul className="shelf">{products.map((p) => <ShelfItem key={p.id} product={p} />)}</ul>}
    </>
  );
}

function AddProduct({ onAdded }: { onAdded: (product: Product) => void }) {
  const [url, setUrl] = useState("");
  const [target, setTarget] = useState("");
  const [errors, setErrors] = useState<{ url?: string; target?: string; form?: string }>({});
  const [added, setAdded] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setAdded(null);
    const targetPrice = target.trim() ? parseMoney(target) : null;
    const invalid = {
      ...(!safeUrl(url.trim()) && { url: "Paste the full address, starting with https://" }),
      ...(target.trim() && targetPrice === null && { target: "Enter a price like 1299 or 1299,50" }),
    };
    setErrors(invalid);
    if (Object.keys(invalid).length) return;
    setBusy(true);
    try {
      const { product } = await api.addProduct(url.trim(), targetPrice);
      onAdded(product);
      setAdded(product.name);
      setUrl("");
      setTarget("");
    } catch (err) {
      setErrors({ form: messageOf(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="add" onSubmit={submit} noValidate aria-label="Track a product">
      <Field label="Product link" type="url" inputMode="url" placeholder="https://" autoComplete="off"
        value={url} onChange={(e) => setUrl(e.target.value)} error={errors.url} />
      <Field label="Target price (optional)" inputMode="decimal" autoComplete="off"
        value={target} onChange={(e) => setTarget(e.target.value)} error={errors.target} hint="In the shop's currency" />
      <button className="button button-primary" disabled={busy}>{busy ? "Reading price…" : "Track price"}</button>
      {busy && <p className="sr-only" role="status">Reading the price from the shop</p>}
      {errors.form && <Notice tone="error">{errors.form}</Notice>}
      {added && <Notice tone="ok">Now tracking {added}.</Notice>}
    </form>
  );
}

function ShelfItem({ product: p }: { product: Product }) {
  const good = p.active ? deal(p) : null;
  return (
    <li className={`item${p.active ? "" : " item-paused"}`}>
      <div className="item-image"><ProductImage product={p} /></div>
      <div className={`tag${good ? " tag-deal" : ""}`}>
        <h2><Link to={`/products/${encodeURIComponent(p.id)}`}>{p.name}</Link></h2>
        <p className="shop">{p.shop}</p>
        <Price amount={p.currentPrice} currency={p.currency} />
        <Change product={p} />
        <p className="lowest">Lowest {formatMoney(p.lowestPrice, p.currency)}</p>
        {good && <p className="state"><strong>{good}</strong></p>}
        {!p.active && <p className="state"><strong>Paused</strong></p>}
        {p.active && p.lastError && <p className="state state-error"><strong>Last check failed</strong></p>}
        {p.inStock === false && <p className="state">Out of stock</p>}
      </div>
    </li>
  );
}

function EmptyShelf() {
  return (
    <section className="empty">
      <div className="empty-rail" aria-hidden="true"><span /><span /><span /></div>
      <h2>Nothing on the shelf yet</h2>
      <p>
        Open a product in any online shop, copy its address and paste it into Product link above.
        Add a target price if you only care about a certain amount.
      </p>
      <p>To get alerts, <Link to="/settings">connect Discord in Settings</Link>.</p>
    </section>
  );
}
