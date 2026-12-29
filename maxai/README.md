# MaxAI

MaxAI is a Next.js App Router application with anonymous, browser-session chat history. It uses React, TypeScript, Vercel AI SDK 7, OpenRouter, Mongoose, MongoDB and Zod.

## Local setup

Use Node.js 22.13+ or a newer supported LTS release, npm and MongoDB 5.0+ with permission to create indexes. Run commands from the directory containing package.json.

1. Run `npm ci` on a fresh checkout.
2. Add any missing keys below to `.env.local`. Preserve existing values. Keep credentials private and never prefix them with NEXT_PUBLIC_.
3. Run `npm run seed` against a development database to insert 20 fictional films, 10 fictional users and 20 linked reviews. Reruns use insert-only upserts. Check the database name before seeding.
4. Run `npm run dev` and open http://localhost:3000. Restart after environment changes.

| Variable | Purpose |
| --- | --- |
| MONGODB_URI | MongoDB connection string including database name. Required for persistent history, limits, preferences, logs, ratings and sample data. |
| MONGODB_READONLY_URI | Optional separate reader for the database tool. Grant only find on movies, users and reviews. Without it the tool uses the application account. A configured reader failure never falls back to the writer. |
| OPENROUTER_API_KEY | Server-only key for chat and automatic tool selection. |
| OMDB_API_KEY | Server-only movie key from [OMDb](https://www.omdbapi.com/). |
| MAXAI_SESSION_SECRET | Stable, random secret shared by all instances. Production requires at least 32 characters. Generate using a password manager. Rotation invalidates previous sessions. |
| OPENROUTER_MODEL | Optional tool-capable model. Defaults to openai/gpt-4o-mini. |
| OMDB_CACHE_TTL_SECONDS | Positive integer, default 86400, maximum 31536000. |
| MAXAI_TRUSTED_IP_HEADER | Optional single-IP header name. Only enable behind an exclusive trusted proxy that overwrites this header and blocks direct access. Missing or invalid addresses return 503 when this option is enabled. |
| MAXAI_TEST_MONGO_URI | Optional separate, disposable, freshly seeded test database for integration tests. Never point this at user data. |

Production needs HTTPS, MongoDB, a stable secret and consistent public host/protocol forwarding. The homepage builds without credentials. Development without MongoDB uses temporary chat state and process-local quotas. Without a secret the development process generates a temporary signing key. Production rejects API use when persistent protection is unavailable.

## Architecture and usage

- `app/page.tsx` hosts one AI SDK Chat per open conversation. New Chat starts a blank conversation. Sending the first message creates a saved thread. The initial title is limited to ten graphemes including three dots. The sidebar opens older chats, deletes individual chats, clears this session's history and edits up to eight favorite genres. Clearing history keeps ratings and preferences.
- `app/api/chat/route.ts` validates requests, restores recent context, streams from OpenRouter, selects tools automatically, and saves server-produced text and card data. General chat can run without tools. Stop cancels generation. The system prompt includes saved genres only for recognized movie recommendation requests.
- `app/api/history/route.ts` lists 25 threads per page or retrieves one by id with GET, saves favorite genres with PATCH, and deletes a thread or resets history with DELETE. The latest thread opens on refresh. Thread IDs are always scoped by the verified session. Only the signed cookie identifies the owner.
- `lib/db/connect.ts` reuses a Mongoose connection. Models define review references, unique IDs, session indexes and movie cache expiration. ToolLog stores session ID, tool, outcome, duration in milliseconds and timestamp. Tool logging is best effort.
- The database tool compiles validated filters into read-only queries over movies, users and reviews. It supports groups, counts, numeric summaries and joins. Results are projected to approved fields and limited to 20 rows. User email addresses are excluded. Try “Count movies by genre.”
- The movie tool searches by title or IMDb ID. Cards request further details and pages through POST /api/movies. Recommendations use local sample titles and enrich matching records. Fictional samples are labeled. Actor searches only cover cached cast lists.
- The joke tool queries [icanhazdadjoke](https://icanhazdadjoke.com/api) with no API key. Categories use text heuristics and local classifications. Coverage varies. Ratings use POST /api/jokes/rating. A single atomic update sets, switches or removes a session vote and adjusts counters. Restored cards reload live counts.

## Safety and limits

- A server-created HMAC-signed HttpOnly, SameSite=Strict session cookie is scoped to /api and uses Secure in production. Invalid cookies are rejected and cleared. Closing a browser session, clearing cookies or rotating the secret can permanently remove access to anonymous records. There is no account recovery. Deleting a thread does not delete tool logs.
- JSON mutations enforce origin and fetch-site checks. Request bodies are streamed with limits of 512000 bytes for chat and 4096 for other endpoints. User messages are limited to 8000 characters. Persistent chat uses a recent context window of 32000 characters and up to 99 saved turns/messages per document before a new chat is needed.
- Only server-generated card outputs are saved. Raw HTML in Markdown is disabled, inline model images are suppressed, and poster origins are allowlisted. Headers restrict framing, object embeds, browser permissions and referrers. Tool results are untrusted data. Prompt guidance supplements server-side Zod validation, escaped literal searches and restricted operations.
- MongoDB fixed-window counters in RequestBudget enforce global and per-session limits across restarts. Trusted IP quotas apply only if configured. Per-minute session/IP/global limits are chat 12/40/100, history 90/240/1200, ratings 30/80/600, movies 20/60/150 and tool executions 30/100/300. TTL indexes remove expired windows. Local service throttles also apply.
- Each chat reserves 6144 output tokens before streaming against a shared hourly budget of 614400. This conservative cap includes interrupted requests. Each of up to three steps has a 2048 output token ceiling. Input is limited separately by size. Tool calls are capped at three per request. Chat has a 60-second deadline. External lookups use bounded timeouts and retries.
- Chat content and relevant tool data are sent to the configured model provider. Avoid entering secrets. Movie and joke lookups send search terms to their respective providers.

## Tests and troubleshooting

Run `npx tsc --noEmit`, `npx eslint .`, `npx vitest run` and `npm run build`. Run `npm start` after building. Vitest simulates external provider streams and errors. The connection test pings only MAXAI_TEST_MONGO_URI. Set MAXAI_TEST_READONLY_URI to a disposable account with only find on the three sample collections to run the reader permission check. Tests needing seeded records, mutations or persistent budgets require MAXAI_TEST_MONGO_URI in the test process environment. For a complete run set both MongoDB variables to the same fresh test database, seed once and run Vitest. Use a new disposable database for repeated runs because votes, logs and quota counters persist.

- HTTP 401 from OpenRouter or OMDb means credentials need checking on the server. Verify names and restart. A reachable service can still reject the key. Check provider credits and model support for tools.
- HTTP 403 can indicate an invalid signature, blocked cookies or a mismatched origin. Reload after invalidation, verify HTTPS and ensure every process shares the same secret.
- HTTP 429 indicates a quota. Wait for the relevant minute or hour window before retrying.
- HTTP 503 or unavailable history can indicate absent configuration or a database outage. Check database name, network access, permissions and index creation. A working isolated test database does not verify the configured database.
- If no matching sample data appears, check that the application and seed script target the same database. If cache lookups fail, OMDb can still serve a direct search when available.
- If Turbopack reports loopback EACCES, allow its local worker connections in the development environment.

