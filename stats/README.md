# Wolfpack install counter

A Cloudflare Worker that counts Wolfpack installs without knowing who anyone is.

Once a day, a copy of Wolfpack that has the count on sends one request with four things:

- a random ID it made on its first launch (not tied to you, your account or your machine)
- the Wolfpack version
- the system (macOS, Windows or Linux)
- the processor type (arm64 or x64)

The ID is hashed before it is stored. IP addresses are never stored and requests are not logged.
To stop one network from flooding the count, a one way hash of the address, salted with a secret
and the day, is kept for two days. Nothing about your rooms, agents, files, prompts or keys is ever
sent. Turn the count off in Wolfpack under Settings.

Set up once: `npx wrangler@4 d1 create wolfpack-stats`, and put the `database_id` it prints into
`wrangler.jsonc`.

Deploy: `npx wrangler@4 d1 migrations apply wolfpack-stats --remote`, then `npx wrangler@4 deploy`.
Put the address it prints, with `/v1/ping` at the end, into `COUNT` in `shared/links.ts`; until then
Wolfpack counts nothing.
The totals are at `/stats?key=...` for whoever holds STATS_KEY.
