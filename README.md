# Backline

Backline is a rehearsal equipment booking demo. Guests can reserve a one-hour slot, cancel a reservation, and book the same slot again. PostgreSQL prevents double bookings when two requests reach the same demo workspace at once.

Built with JavaScript, Node.js, Express, and PostgreSQL. Uses fictional inventory and guest sessions.

## Run locally

Requires Node.js 22 or newer and PostgreSQL 17 or newer. With Docker installed, run these commands in PowerShell.

```powershell
npm.cmd ci
Copy-Item .env.example .env
docker compose up -d --wait
npm.cmd run db:migrate
npm.cmd start
```

Open [Backline on localhost](http://127.0.0.1:3000). For an existing PostgreSQL instance, set `DATABASE_URL` in `.env` and skip the Docker command.

Run `npm.cmd test` for unit tests and `npm.cmd run test:integration` for API tests. Integration tests use a separate `TEST_DATABASE_URL`.
