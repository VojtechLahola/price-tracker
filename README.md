# Price Tracker

[![CI](https://github.com/VojtechLahola/price-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/VojtechLahola/price-tracker/actions/workflows/ci.yml)

Paste a product link from an online shop. The app checks the price regularly, draws its history and sends a Discord message when it drops.

![Product list](docs/products.png)
![Price history](docs/detail.png)

*Screenshots use the included demo shop and sample price history.*

## Features

- Works with shops that publish structured product data (JSON-LD, microdata or product meta tags), so there is no code per shop
- Price history chart with an optional target price
- Discord alert when the price reaches the target, or on any drop if no target is set
- Accounts, where each user sees only their own products

## Run it

With Docker:

```sh
docker compose up --build
```

Open http://localhost:3000.

For development you need Node 22 and a PostgreSQL database:

```sh
cp .env.example .env
docker compose up -d db
npm install
npm run dev          # web app on http://localhost:5173
```

To try it without a real shop, set `ALLOW_PRIVATE_HOSTS=true` in `.env`, run `npm run demo:shop` and add a link from http://localhost:4000. Its prices keep changing. Never enable that setting on a public server.

## Tests

```sh
docker compose exec db createdb -U postgres price_tracker_test   # once
npm test
```

The API tests use a real PostgreSQL database, which they empty. Set `TEST_DATABASE_URL` to use a different one.

## How it works

```
web/      React + Vite, hand-written CSS and SVG chart
server/   Fastify API, scheduler and scraper
shared/   API types used by both
```

A few decisions worth explaining:

- **Prices are integers** in minor units (haléře, cents), because floating point can't store 0.1 exactly.
- **Users submit URLs that the server opens**, which could be abused to reach internal services (SSRF). The scraper resolves the address, refuses private networks, connects only to the address it checked, and repeats this for every redirect.
- **Jobs are claimed with `FOR UPDATE SKIP LOCKED`**, so several servers could run without checking the same product twice. Failing products are retried less and less often.
- **Pages are untrusted input.** Download size, time and nesting depth are limited.
- **It is polite to shops:** it follows `robots.txt`, identifies itself and leaves at least 2 seconds between requests to one host.
- **Passwords** are hashed with scrypt, and the database stores only a hash of each session token.

## Limits

- Prices that only appear after JavaScript runs can't be read.
- Some shops block automated requests or forbid them in their terms. Check before tracking.
- Failed Discord alerts are logged, not retried.
- Rate limits are kept in memory, so they apply per server.

## Licence

[MIT](LICENSE)
