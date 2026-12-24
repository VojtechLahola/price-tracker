import { useState } from "react";
import { Link, Navigate, NavLink, Outlet, Route, Routes, useLocation } from "react-router";
import { api, messageOf } from "./api";
import { AuthProvider, useAuth } from "./auth";
import { LoadError, Notice } from "./components/ui";
import { AuthPage } from "./pages/AuthPage";
import { ProductPage } from "./pages/ProductPage";
import { ProductsPage } from "./pages/ProductsPage";
import { SettingsPage } from "./pages/SettingsPage";

export function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route element={<SignedOut />}>
          <Route path="/login" element={<AuthPage key="login" mode="login" />} />
          <Route path="/register" element={<AuthPage key="register" mode="register" />} />
        </Route>
        <Route element={<SignedIn />}>
          <Route index element={<ProductsPage />} />
          <Route path="/products/:id" element={<ProductPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<NotFound />} />
        </Route>
      </Routes>
    </AuthProvider>
  );
}

function SignedOut() {
  const { user } = useAuth();
  const from = (useLocation().state as { from?: string } | null)?.from;
  return user ? <Navigate to={from ?? "/"} replace /> : <Outlet />;
}

function SignedIn() {
  const { user, error, retry, setUser } = useAuth();
  const { pathname } = useLocation();
  const [logoutError, setLogoutError] = useState<string | null>(null);

  if (error) return <main className="page"><LoadError message={error} onRetry={retry} /></main>;
  if (user === undefined) return <main className="page"><p role="status">Loading…</p></main>;
  if (user === null) return <Navigate to="/login" replace state={{ from: pathname }} />;

  async function logout() {
    setLogoutError(null);
    try {
      await api.logout();
      setUser(null);
    } catch (e) {
      setLogoutError(messageOf(e));
    }
  }

  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="topbar">
        <div className="topbar-inner">
          <Link to="/" className="brand">Price Tracker</Link>
          <nav aria-label="Main">
            <NavLink to="/" end>Products</NavLink>
            <NavLink to="/settings">Settings</NavLink>
            <button type="button" onClick={logout} title={user.email}>Log out</button>
          </nav>
        </div>
      </header>
      <main id="main" className="page" tabIndex={-1}>
        {logoutError && <Notice tone="error">{logoutError}</Notice>}
        <Outlet />
      </main>
    </>
  );
}

function NotFound() {
  return (
    <>
      <title>Page not found | Price Tracker</title>
      <h1>Page not found</h1>
      <p><Link to="/">Go to your products</Link></p>
    </>
  );
}
