# SafeToCall PR contract check (GitHub Action)

A pull request that adds a contract address to your config is a pull request that will, sooner or
later, send transactions to that address. This action reads the diff, finds the EVM addresses the
pull request **adds or changes** (in `addresses.json`, `.env.example`, deploy scripts, TS / Python /
Solidity constants, YAML, TOML), works out the chain of each one, checks each new address with
[SafeToCall](https://safetocall.xyz/docs) and writes **one** PR comment (and the job summary) with the
verdict, the reason and the `not_checked` list of every address.

The job fails on `stop` (configurable: also on `caution`). It never turns a missing or unfinished
answer into "no flags found".

## Workflow (10 lines)

```yaml
on: pull_request
permissions: { contents: read, pull-requests: write }
jobs:
  safetocall:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 2 }
      - uses: safetocall/pr-contract-check@v0
        with: { api-key: "${{ secrets.SAFETOCALL_API_KEY }}", default-chain: "8453" }
```

- `fetch-depth: 2` lets the action diff the pull request merge commit against its base parent
  (`fetch-depth: 0` works too). With the default depth of 1 the action stops with a message saying so.
- No comment wanted? Set `comment: false` and drop `pull-requests: write`; the report still goes to
  the job summary and to a JSON file (`report-json` output).
- `default-chain` is optional. Without it, an address with no chain hint is listed as "no chain
  hint" and not sent.

## Key or no key

| | Without a key | With a free developer key |
|---|---|---|
| How | nothing to set up | `curl -X POST https://safetocall.xyz/v1/keys/free` once, store `api_key` as the secret `SAFETOCALL_API_KEY` |
| Route | remote MCP tool (free tier) | `GET /v1/check` with `Authorization: Bearer` |
| Answer | condensed: verdict, reason, not_checked, signature | full signed answer, incl. block and evidence |
| Limits | 10 checks a minute and 30 a day **per IP** (GitHub runners share IPs); this action checks at most 10 addresses per run | 100 checks a day per key (a cached answer uses 1, a fresh one 2.5), 10 calls a minute; at most 50 addresses per run |

Pull requests from forks do not get your secrets, so they run without a key. Over a limit the
service answers HTTP 429; the action waits for `Retry-After` once, then lists the address as "not
checked (error)". Nothing is ever charged by this action: it does not use the paid x402 routes.

## What the comment looks like

From `examples/` (three answers recorded from the free `/v1/sample` routes on 2026-12-14, three
hand-written test answers):

| Verdict | Address | Chain (from) | Where | Reason |
|---|---|---|---|---|
| **stop** | `0x348BB716bc4378560cD269F4A039aba957E24d1B` | Ethereum (1) (parent key "ethereum") | `config/addresses.json:8` | simulated sell reverts (honeypot): Error(transfer failed) |
| **caution** | `0xfB69…d359` | Arbitrum One (42161) (name on the same line) | `src/constants.py:4` | owner/upgrade authority ends in a single key (EOA) |
| not finished (caution so far) | `0x5aAe…BeAed` | Base (8453) (default-chain) | `scripts/deploy.ts:9` | token checks still running |
| no usable answer | `0x5290…9EE7` | Base (8453) (config path rule) | `deployments/base/vault.json:2` | answer without not_checked |
| no flags found in the checks that ran | `0x2626664c2603336E57B271c5C0b26F421741e481` | Base (8453) (parent key "base") | `config/addresses.json:4` (+1 more) | no warning signal found in the checks that ran (…) see not_checked |

In key and free mode the action checks the signature of every answer on the runner, with no extra request: an answer that is not
signed by SafeToCall for this chain and address, was changed, or is older than 10 minutes shows as "no usable answer". A `stop`
counts in any case.

Below the table: the `not_checked` list, block and signature of every answer, then every address
seen and not sent, with the reason (zero address, precompile, placeholder, in a comment, wrong
EIP-55 checksum, moved, no chain hint, chain not supported, over the cap). Wording rules: the comment
says "no flags found in the checks that ran", never anything stronger, and always lists `not_checked`.

Run it yourself, offline: `npm run example` (exit code 1 because of the `stop`).

## How the chain of an address is decided

The rules are tried in this order; the comment shows which one decided ("Chain (from)").

1. A comment on the line or the line above: `// safetocall-chain: 8453` (or `base`). `safetocall-ignore` skips the address.
2. A path rule from `chain-paths` or the config file: `deployments/base/** = 8453`.
3. A chain id next to the address: `chainId: 8453` / `"chain_id": 10` / `network: "arbitrum"` on the same line or in the same object.
4. A parent key: `{"base": {"router": "0x…"}}`, `{"8453": {…}}`, YAML `arbitrum:` blocks, TOML `[bsc]`, TS / Python dict keys.
5. The file path: `deployments/base/`, Foundry `broadcast/Deploy.s.sol/42161/run-latest.json`, `addresses.arbitrum.json`.
6. Names on the same line: `BASE_ROUTER=0x…`, `[arbitrum.id]: "0x…"`, `8453: "0x…"`.
7. `default-chain`.

Testnets (`sepolia`, `base-sepolia`, …), local networks and chains SafeToCall does not answer for
are listed as "chain not supported", never sent to a mainnet. Hints that disagree (for example
`POLYGON_ARBITRUM_BRIDGE`) are listed as "chain hints disagree", not guessed. The word "base" counts
as the chain except in compounds like `BASE_URL`, `baseToken`, `baseFee`, and except in source
folders (`src/base/Owned.sol`).

## Config file (optional): `.github/safetocall.json`

```json
{
  "default_chain": 8453,
  "max_addresses": 10,
  "fail_on": "stop",
  "paths": [{ "glob": "deployments/base/**", "chain": 8453 }],
  "exclude": ["scripts/legacy/**"],
  "ignore_addresses": ["0x4200000000000000000000000000000000000006"]
}
```

Action inputs win over the file. Default excludes: `node_modules`, `vendor`, build output, lock
files, minified files, tests (`test/`, `tests/`, `*.test.*`, `*.spec.*`, `*.t.sol`), fixtures and
mocks. Set `default-excludes: false` to read them too.

## Inputs and outputs

| Input | Default | |
|---|---|---|
| `api-key` | empty | free developer key or check-pack key, from a secret |
| `mode` | auto | `auto`, `key`, `free`, `sample` (demo addresses), `offline` (recorded answers in `answers-dir`) |
| `max-addresses` | 10 | per run; 10 at most without a key, 50 with one |
| `fail-on` | `stop` | `stop`, `caution` (also fails on a `caution` that was still running), `never` |
| `fail-on-unchecked` | false | also fail when an address has no finished answer |
| `fail-on-bad-checksum` | false | also fail on a wrong EIP-55 checksum |
| `default-chain`, `chain-paths`, `config` | | chain rules (above) |
| `include-paths`, `exclude-paths`, `default-excludes` | | which files are read |
| `include-comments`, `check-moved`, `ignore-addresses` | false, false, empty | |
| `comment`, `github-token` | true, `github.token` | the one PR comment |
| `diff-file`, `base-ref`, `head-ref` | | read a diff file, or diff other commits |
| `timeout-seconds` | 30 | per check |

Outputs: `result` (`pass` / `fail`), `checked-count`, `stop-count`, `caution-count`,
`no-flags-count`, `not-finished-count`, `skipped-count`, `report-json`.

Exit code: 0 = no failing verdict, 1 = failing verdict(s), 2 = the action could not run (bad input,
no diff).

## Permissions, network, data

- Permissions: `contents: read`; `pull-requests: write` for the comment.
- Network: `https://safetocall.xyz` for the checks; the GitHub API of your workflow (`GITHUB_API_URL`)
  to read and write the one comment, and nothing else. The action has no dependencies to install.
- Sent to SafeToCall: the chain id and the address. Not the repository name, the file or the diff.
- The key is masked in the log and sent in a header, never in a URL.
- Text from the service and from the diff is escaped in the comment (no links, images, HTML or
  @mentions) and in the log (it cannot start a workflow command).
- Use the `pull_request` event. `pull_request_target` runs with your secrets on fork code; the action
  warns when it sees it.

## What this does not do

- It is not an audit. A SafeToCall answer covers the checks that ran and lists what it did not look
  at in `not_checked`: business logic, roles, key security, dependencies and more.
- It reads text, not code paths. An address built at run time (from an env var set elsewhere, a
  registry lookup, CREATE2) is not in the diff and is not checked.
- Chain inference is a set of rules, not knowledge of your project. Check the "Chain (from)" column,
  and pin chains with a path rule or a `safetocall-chain` comment where it matters.
- "Moved" is decided by address alone: an address removed from a Base file and added to an Arbitrum
  file is listed as moved, not checked (`check-moved: true` changes that).
- Without the full file text (diff-file mode on a changed file), a block comment that starts above
  the hunk is not seen.
- A verdict is about the moment of the check. A contract can change after the pull request is merged;
  for that, check again before each transaction (see https://safetocall.xyz/connect).
- Without a key, the free tier is shared per IP; on busy GitHub runners checks may be rate limited
  and are then reported as not checked.

## Run it locally

```sh
node src/cli.mjs --diff my.diff --repo . --mode offline --answers examples/example-answers
SAFETOCALL_API_KEY=stc_free_... node src/cli.mjs --diff my.diff --repo . --mode key --default-chain 8453
npm test
```

Node 20 or newer, no `npm install` needed.

## License

MIT, Copyright (c) 2026 Shahar Avraham.
