<p align="center">
  <img src=".github/logo.svg" width="96" height="96" alt="">
</p>

<h1 align="center">Gateweave Guard</h1>

Security in one place for teams on Cloudflare. Guard reads your account's Security Insights, your
zones' WAF and bot activity, and the lockfiles of your repositories, and shows what is wrong in one
list. A finding becomes a Gateweave Track issue, or a fix pull request from Gateweave Agents.

Guard only reads. It never changes a Cloudflare setting or a repository by itself.

To run Guard on your own Cloudflare account, from a fresh clone to a connected account, follow the
[quickstart](docs/quickstart.md).

Your AI assistant can ask it what is wrong: paste `https://<your-guard>/mcp` into Claude Code or any
MCP client and sign in. See [docs/self-hosting.md](docs/self-hosting.md).

> **Status: early.** It works end to end and Gateweave runs it for its own account, but it is new:
> expect changes, and read [docs/architecture.md](docs/architecture.md) before you rely on it.

## Getting started

Requirements: Node.js 24 (see `.node-version`; 22+ works) and pnpm 12.

```sh
pnpm install
pnpm doctor      # checks Node, pnpm and the local setup, with fixes for anything missing
pnpm dev:setup   # one-time: create .dev.vars and migrate the local D1 database
pnpm dev         # http://localhost:4760
```

`pnpm dev` runs the app on http://localhost:4760 (Workers, D1 and Durable Objects local).

To deploy Guard on your own Cloudflare account instead of running it locally, see
[docs/self-hosting.md](docs/self-hosting.md).

## Scripts

| Command     | Purpose                                                                      |
| ----------- | ---------------------------------------------------------------------------- |
| `dev`       | Run the app on http://localhost:4760 (Workers, D1 and Durable Objects local) |
| `doctor`    | Check the local toolchain and setup, with fixes for anything missing         |
| `check`     | Biome lint and format check (`pnpm format` fixes most findings)              |
| `format`    | Biome check with fixes applied                                               |
| `typecheck` | Type-check every package (regenerates Wrangler and route types first)        |
| `test`      | Run every test suite                                                         |
| `build`     | Production build                                                             |
| `verify`    | Everything CI runs: check, typecheck, test, build                            |

Scope a command to one package with `pnpm --filter <name> <script>`, for example
`pnpm --filter @gateweave/guard-web test`.

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

Licensed under the GNU Affero General Public License v3.0 only.
