# Bechedaw Server

REST API backend for **Bechedaw.com**, built with Node.js, Express 5, and the MongoDB Native Driver.

## Features

- Public browsing APIs for approved listings, categories, featured reviews, and contact submissions.
- Better Auth JWKS / JWT verification (`jose`) on every protected endpoint, always reloading user `role`, `sellerStatus`, and `isBanned` from MongoDB.
- Role-based authorization (`user`, `seller` with admin approval, `admin`) and strict resource ownership checks.
- MongoDB Native Driver with idempotent indexes across `users`, `categories`, `listings`, `orders`, `payments`, `reviews`, `sellerApplications`, and `notifications`.
- Server-side search, filtering (category, condition, price range, location), sorting, and pagination.
- Stripe Checkout Session creation (prices loaded strictly from MongoDB), raw-body webhook signature verification, idempotent payment fulfilment, and admin refunds.
- Google Gemini AI shopping assistant that sends only real approved listings and validates returned listing IDs against the database.
- MongoDB aggregation pipelines for buyer, seller, and admin analytics.
- Database-backed personal and admin notifications.
- Local file upload handling (`multer`) served read-only from `/uploads`.

## Tech Stack

- Node.js (ES Modules, `>=20`)
- Express 5
- MongoDB Native Driver
- `jose` (JWT / JWKS verification)
- Zod (request validation)
- Stripe SDK
- `@google/genai` (Gemini API)
- Multer, Helmet, CORS, Express Rate Limit

## Installation

```bash
npm install
```

## Run Commands

```bash
# Development server with auto-reload
npm run dev

# Production start
npm start

# Safe admin seeding (reads credentials from environment variables or defaults documented in script)
npm run seed:admin

# Seed sample marketplace categories, users, and listings
npm run seed
```

## Environment Variable Names

Configure these in `.env`. Never commit or share secret values.

- `PORT` — HTTP port (default: `5000`)
- `NODE_ENV` — Runtime environment (`development` / `production`)
- `MONGODB_URI` — MongoDB connection string
- `DB_NAME` — MongoDB database name (default: `bechedaw`)
- `CLIENT_URL` — Allowed frontend origin (e.g. `http://localhost:3000`)
- `CLIENT_URLS` — Optional comma-separated additional allowed origins
- `BETTER_AUTH_URL` — Frontend/Better Auth base URL used to fetch JWKS keys (`/api/auth/jwks`)
- `GEMINI_API_KEY` — Google Gemini API key for the AI shopping assistant
- `GEMINI_MODEL` — Optional Gemini model override
- `STRIPE_SECRET_KEY` — Stripe secret key (test mode)
- `STRIPE_WEBHOOK_SECRET` — Stripe webhook signing secret from Stripe CLI / Dashboard

## Stripe Webhook Setup

1. Install the Stripe CLI and log in (`stripe login`).
2. Start forwarding webhook events to this server:
   ```bash
   stripe listen --forward-to http://localhost:5000/api/payments/webhook
   ```
3. Add the printed signing secret as `STRIPE_WEBHOOK_SECRET` in `bechedaw-server/.env`.
4. Restart the server.

> Orders are **never** marked paid on the success page redirect. Only the signature-verified `POST /api/payments/webhook` handler marks orders paid and claims listings atomically.

## API Overview

| Prefix | Auth | Purpose |
| --- | --- | --- |
| `GET /api/health` | Public | Server and integration status check |
| `/api/listings` | Public / Optional JWT | Browse, filter, search, paginate, and view listings |
| `/api/categories` | Public | List active marketplace categories |
| `/api/reviews` | Public (`featured`) / JWT | Featured reviews, create review (delivered paid orders only), my reviews |
| `/api/contact` | Public (rate-limited) | Contact form submission (notifies admins) |
| `/api/ai/assistant` | Public (rate-limited) | Gemini AI shopping assistant grounded in live listings |
| `/api/users` | JWT | Get and update own profile |
| `/api/wishlist` | JWT | Get, add, and remove wishlist items |
| `/api/seller-applications` | JWT | Check status and apply to become a seller |
| `/api/orders` | JWT | Buyer orders, checkout session creation, cancel, confirm delivery |
| `/api/payments/me` | JWT | Buyer payment history |
| `POST /api/payments/webhook` | Stripe Signature | Raw-body Stripe webhook endpoint |
| `/api/notifications` | JWT | Personal notifications & mark as read |
| `/api/uploads` | JWT | Image and document uploads |
| `/api/seller/*` | Approved Seller | Seller analytics, listings CRUD, sales/orders, payments |
| `/api/admin/*` | Admin | Platform analytics, users, sellers, applications, listings moderation, categories CRUD, orders/refunds, payments, reviews |
