/** All prices are integers in minor units (haléře, cents). 129900 CZK = 1 299,00 Kč. */
export interface User { id: string; email: string }
export interface Product {
  id: string; url: string; name: string; shop: string; imageUrl: string | null;
  currency: string; currentPrice: number; previousPrice: number | null;
  lowestPrice: number; highestPrice: number; targetPrice: number | null;
  inStock: boolean | null; active: boolean;
  lastCheckedAt: string; lastError: string | null; createdAt: string;
}
export interface PricePoint { price: number; checkedAt: string }
export interface Settings { discordWebhookUrl: string | null }
/** Every non-2xx response. */
export interface ApiError { error: string }

/*
 * HTTP API (JSON, session cookie "sid"; everything except register/login needs it, else 401)
 * POST   /api/auth/register  {email,password}  201 {user}   409 taken, 400 invalid (password min 8)
 * POST   /api/auth/login     {email,password}  200 {user}   401
 * POST   /api/auth/logout                      204
 * GET    /api/auth/me                          200 {user}
 * GET    /api/products                         200 {products: Product[]}  newest first
 * POST   /api/products       {url, targetPrice?: number|null}  201 {product}  409 already tracked, 422 price not readable
 * GET    /api/products/:id                     200 {product, history: PricePoint[]}  oldest first, 404
 * PATCH  /api/products/:id   {name?, targetPrice?, active?}    200 {product}
 * DELETE /api/products/:id                     204
 * POST   /api/products/:id/check               200 {product}  429 if checked < 60 s ago; failed check still 200 with lastError set
 * GET    /api/settings                         200 {settings}
 * PUT    /api/settings       {discordWebhookUrl: string|null}  200 {settings}
 * POST   /api/settings/test-alert              204, 400 if no webhook, 502 if Discord failed
 * GET    /api/health                           200 {ok:true}
 */
