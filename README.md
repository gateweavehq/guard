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

Requirements: [Node.js](https://nodejs.org) 26, the version in `.node-version` (22+ works) and
[Bun](https://bun.com/docs/installation) 1.5. Bun installs the packages and starts the scripts, which
run on Node.

```sh
bun install
bun run doctor      # checks your toolchain and setup, and explains how to fix anything missing
bun run dev:setup   # one-time: creates .dev.vars and migrates the local D1 database
bun run dev         # http://localhost:4760
```

The app runs on http://localhost:4760, with Workers, D1 and Durable Objects local. To run Guard on
your own Cloudflare account instead, see [docs/self-hosting.md](docs/self-hosting.md).

## Scripts

| Command             | What it does                                             |
| ------------------- | -------------------------------------------------------- |
| `bun run dev`       | Run the app locally with Workers, D1 and Durable Objects |
| `bun run doctor`    | Check the local toolchain and setup                      |
| `bun run check`     | Lint and format check (Biome)                            |
| `bun run format`    | Apply formatting and safe lint fixes                     |
| `bun run typecheck` | Type-check every package                                 |
| `bun run test`      | Run every test suite                                     |
| `bun run build`     | Production build                                         |
| `bun run verify`    | Everything CI runs: check, typecheck, test and build     |

To contribute, see [CONTRIBUTING.md](CONTRIBUTING.md). Report security problems privately, as
[SECURITY.md](SECURITY.md) describes.

Licensed under the GNU Affero General Public License v3.0 only.
