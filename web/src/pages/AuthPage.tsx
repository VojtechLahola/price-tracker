import { useState, type FormEvent } from "react";
import { Link, useLocation } from "react-router";
import { api, messageOf } from "../api";
import { useAuth } from "../auth";
import { Field, Notice, Price } from "../components/ui";

export function AuthPage({ mode }: { mode: "login" | "register" }) {
  const { setUser } = useAuth();
  const { state } = useLocation();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const isLogin = mode === "login";
  const action = isLogin ? "Log in" : "Create account";

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      const res = await api[mode](String(form.get("email")).trim(), String(form.get("password")));
      setUser(res.user);
    } catch (err) {
      setError(messageOf(err));
      setBusy(false);
    }
  }

  return (
    <main className="auth">
      <title>{`${action} | Price Tracker`}</title>
      <section className="auth-intro">
        <p className="brand">Price Tracker</p>
        <div className="steps" aria-hidden="true">
          {[149000, 129900, 99900].map((amount) => (
            <div className="step" key={amount}><div className="step-label"><Price amount={amount} currency="CZK" /></div></div>
          ))}
        </div>
        <p className="auth-pitch">Paste a product link. Get a Discord message when the price drops.</p>
      </section>
      <section className="auth-form">
        <h1>{action}</h1>
        <form onSubmit={submit}>
          <Field label="Email" name="email" type="email" autoComplete="email" required />
          <Field label="Password" name="password" type="password" required minLength={isLogin ? undefined : 8}
            autoComplete={isLogin ? "current-password" : "new-password"} hint={isLogin ? undefined : "At least 8 characters"} />
          {error && <Notice tone="error">{error}</Notice>}
          <button className="button button-primary" disabled={busy}>{busy ? "One moment…" : action}</button>
        </form>
        <p>
          {isLogin ? "New here? " : "Already have an account? "}
          <Link to={isLogin ? "/register" : "/login"} state={state}>{isLogin ? "Create an account" : "Log in"}</Link>
        </p>
      </section>
    </main>
  );
}
