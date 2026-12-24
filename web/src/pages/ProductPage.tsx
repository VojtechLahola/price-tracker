import type { PricePoint, Product } from "@price-tracker/shared";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { api, messageOf, RequestError, type ProductPatch } from "../api";
import { PriceChart } from "../components/PriceChart";
import { Change, Field, LoadError, Notice, Price, ProductImage } from "../components/ui";
import { formatDateTime, safeUrl, timeAgo } from "../lib/format";
import { deal, formatMoney, minorDigits, parseMoney, toInput } from "../lib/money";

type Message = { tone: "error" | "ok"; text: string } | null;

export function ProductPage() {
  const id = useParams().id!;
  // Keyed so that nothing from one product survives into the next.
  return <Detail key={id} id={id} />;
}

function Detail({ id }: { id: string }) {
  const [data, setData] = useState<{ product: Product; history: PricePoint[] } | null>(null);
  const [error, setError] = useState<{ text: string; missing: boolean } | null>(null);
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState<"check" | "pause" | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setData(await api.product(id));
    } catch (e) {
      setError({ text: messageOf(e), missing: e instanceof RequestError && e.status === 404 });
    }
  }, [id]);
  useEffect(() => void load(), [load]);

  const back = <p className="back"><Link to="/">All products</Link></p>;
  if (error?.missing) return <>{back}<h1>Product not found</h1><p>It may have been deleted.</p></>;
  if (error && !data) return <>{back}<LoadError message={error.text} onRetry={load} /></>;
  if (!data) return <>{back}<p role="status">Loading price history…</p></>;

  const { product: p, history } = data;
  const setProduct = (product: Product) => setData((d) => d && { ...d, product });
  const good = p.active ? deal(p) : null;
  const shopUrl = safeUrl(p.url);

  async function check() {
    setBusy("check");
    setMessage(null);
    try {
      const { product } = await api.checkProduct(id);
      setProduct(product);
      if (!product.lastError) {
        setMessage({ tone: "ok", text: "Price checked." });
        await load();
      }
    } catch (e) {
      setMessage({ tone: "error", text: messageOf(e) });
    } finally {
      setBusy(null);
    }
  }

  async function togglePause() {
    setBusy("pause");
    setMessage(null);
    try {
      setProduct((await api.updateProduct(id, { active: !p.active })).product);
    } catch (e) {
      setMessage({ tone: "error", text: messageOf(e) });
    } finally {
      setBusy(null);
    }
  }

  return (
    <>
      <title>{`${p.name} | Price Tracker`}</title>
      {back}
      <div className="detail-head">
        <div className="item detail-item">
          <div className="item-image"><ProductImage product={p} /></div>
          <div className={`tag${good ? " tag-deal" : ""}`}>
            <Price amount={p.currentPrice} currency={p.currency} />
            <Change product={p} />
            {good && <p className="state"><strong>{good}</strong></p>}
          </div>
        </div>
        <div className="detail-info">
          <h1>{p.name}</h1>
          <p>
            {shopUrl ? <a href={shopUrl} target="_blank" rel="noreferrer">View at {p.shop}<span className="sr-only"> (opens in a new tab)</span></a> : p.shop}
            {p.inStock === false && <span className="stock">Out of stock</span>}
          </p>
          <p className="checked">
            {p.active ? "Last checked " : "Paused. Last checked "}
            <time dateTime={p.lastCheckedAt} title={formatDateTime(p.lastCheckedAt)}>{timeAgo(p.lastCheckedAt)}</time>
          </p>
          {p.lastError && <Notice tone="error">The last check failed: {p.lastError}</Notice>}
          <div className="actions">
            <button type="button" className="button button-primary" onClick={check} disabled={busy !== null}>{busy === "check" ? "Checking…" : "Check now"}</button>
            <button type="button" className="button" onClick={togglePause} disabled={busy !== null}>{p.active ? "Pause" : "Resume"}</button>
            <DeleteProduct product={p} />
          </div>
          {message && <Notice tone={message.tone}>{message.text}</Notice>}
        </div>
      </div>

      <section aria-labelledby="history">
        <h2 id="history">Price history</h2>
        <dl className="facts">
          <div><dt>Lowest</dt><dd>{formatMoney(p.lowestPrice, p.currency)}</dd></div>
          <div><dt>Highest</dt><dd>{formatMoney(p.highestPrice, p.currency)}</dd></div>
          <div><dt>Target</dt><dd>{p.targetPrice === null ? "Not set" : formatMoney(p.targetPrice, p.currency)}</dd></div>
        </dl>
        <PriceChart history={history} currency={p.currency} target={p.targetPrice} until={p.lastCheckedAt} />
      </section>

      <EditProduct product={p} onSaved={setProduct} />
    </>
  );
}

function EditProduct({ product: p, onSaved }: { product: Product; onSaved: (product: Product) => void }) {
  const digits = minorDigits(p.currency);
  const [name, setName] = useState(p.name);
  const [target, setTarget] = useState(toInput(p.targetPrice, digits));
  const [errors, setErrors] = useState<{ name?: string; target?: string }>({});
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setMessage(null);
    const targetPrice = target.trim() ? parseMoney(target, digits) : null;
    const invalid = {
      ...(!name.trim() && { name: "Enter a name" }),
      ...(target.trim() && targetPrice === null && { target: digits ? "Enter a price like 1299 or 1299,50" : "Enter a whole number like 1299" }),
    };
    setErrors(invalid);
    if (Object.keys(invalid).length) return;
    const patch: ProductPatch = { name: name.trim(), targetPrice };
    setBusy(true);
    try {
      const { product } = await api.updateProduct(p.id, patch);
      onSaved(product);
      setName(product.name);
      setTarget(toInput(product.targetPrice, digits));
      setMessage({ tone: "ok", text: "Changes saved." });
    } catch (err) {
      setMessage({ tone: "error", text: messageOf(err) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby="edit">
      <h2 id="edit">Name and target</h2>
      <form className="edit" onSubmit={submit} noValidate>
        <Field label="Name" value={name} onChange={(e) => setName(e.target.value)} error={errors.name} />
        <Field label={`Target price (${p.currency})`} inputMode="decimal" autoComplete="off" value={target}
          onChange={(e) => setTarget(e.target.value)} error={errors.target} hint="Leave empty for no target" />
        <button className="button" disabled={busy}>{busy ? "Saving…" : "Save changes"}</button>
        {message && <Notice tone={message.tone}>{message.text}</Notice>}
      </form>
    </section>
  );
}

function DeleteProduct({ product }: { product: Product }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      await api.deleteProduct(product.id);
      navigate("/", { replace: true });
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  }

  return (
    <>
      <button type="button" className="button button-danger" onClick={() => dialog.current?.showModal()}>Delete</button>
      <dialog ref={dialog} aria-labelledby="delete-title">
        <h2 id="delete-title">Delete this product?</h2>
        <p>{product.name} and its whole price history will be removed. This can't be undone.</p>
        {error && <Notice tone="error">{error}</Notice>}
        <div className="actions">
          <button type="button" className="button" autoFocus onClick={() => dialog.current?.close()}>Keep it</button>
          <button type="button" className="button button-danger" onClick={remove} disabled={busy}>{busy ? "Deleting…" : "Delete product"}</button>
        </div>
      </dialog>
    </>
  );
}
