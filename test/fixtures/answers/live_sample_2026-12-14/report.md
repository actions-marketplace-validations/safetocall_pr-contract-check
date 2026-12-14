<!-- safetocall-pr-contract-check -->
### SafeToCall: contract addresses added in this pull request

**This check fails**: 1 stop verdict(s). (stop: 1, caution: 1, no flags found: 1)

| Verdict | Address | Chain (from) | Where | Reason |
|---|---|---|---|---|
| no flags found in the checks that ran | `0x2626664c2603336E57B271c5C0b26F421741e481` | Base (8453) (parent key "base") | `config/addresses.json:3` | no warning signal found in the checks that ran (code age, queued changes, authority, verified source, hidden paths, token checks) - this does not rule out risk; see not\_checked |
| **caution** | `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` | Base (8453) (parent key "base") | `config/addresses.json:4` | issuer-controlled token: a single key can upgrade or freeze it; this is common for issuer-run stablecoins and is listed so you can decide owner/upgrade authority ends in a single key (EOA) |
| **stop** | `0x348BB716bc4378560cD269F4A039aba957E24d1B` | Ethereum (1) (parent key "ethereum") | `config/addresses.json:7` | simulated sell reverts (honeypot): Error(transfer failed) |

<details><summary>What each check did not look at (not_checked), block and signature</summary>

**`0x2626664c2603336E57B271c5C0b26F421741e481` on Base (8453)**: no flags found in the checks that ran

checked at block 70190783 · signed (verify: POST the answer to https://safetocall.xyz/v1/verify)

- business logic / economic bugs in the code (this is not an audit)
- role-based permissions (AccessControl roles, custom modifiers) are not enumerated; only owner()/admin/Safe/timelock interfaces
- security of the keys behind the authority (multisig signers, deployer keys, off-chain infrastructure)
- contracts this contract calls (dependencies, oracles, external hooks) are not checked recursively
- front-end / phishing / approval risks of the transaction you are about to send
- timelock: that execute() really honours the reported delay is inferred from the interface, not proven (only the delay setter is simulated)
- queued changes outside SafeToCall's watch scope (radar covers OZ/Compound/DSPause/governor timelocks of watched assets on chains 1,42161,8453,10,137,56; this contract's own queue is read on demand when its owner/admin chain, roles, pointer…
- token checks (not an ERC-20, or not detected as one)
- hidden paths: calls routed through internal functions can be missed
- flags.admin\_is\_eoa: could not be determined (no owner()/proxy admin/Safe found; authority may be role-based)

**`0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` on Base (8453)**: **caution**

checked at block 70190784 · signed (verify: POST the answer to https://safetocall.xyz/v1/verify)

- business logic / economic bugs in the code (this is not an audit)
- role-based permissions (AccessControl roles, custom modifiers) are not enumerated; only owner()/admin/Safe/timelock interfaces
- security of the keys behind the authority (multisig signers, deployer keys, off-chain infrastructure)
- contracts this contract calls (dependencies, oracles, external hooks) are not checked recursively
- front-end / phishing / approval risks of the transaction you are about to send
- timelock: that execute() really honours the reported delay is inferred from the interface, not proven (only the delay setter is simulated)
- queued changes outside SafeToCall's watch scope (radar covers OZ/Compound/DSPause/governor timelocks of watched assets on chains 1,42161,8453,10,137,56; this contract's own queue is read on demand when its owner/admin chain, roles, pointer…
- token: traps the owner can switch on AFTER you buy (blacklisting a buyer later, raising the tax later) are only visible as owner powers, not simulated
- token: sells were tested on the main WETH/ETH pool; larger sells, other pools, quote tokens and aggregators were not tested
- token: holder concentration and LP lock end dates are not read
- token: sell test of recent buyers did not run (no recent buyer was found)
- token: liquidity lock/burn (v3 liquidity is held as positions, not an LP token; lock/burn not read)
- …and 2 more (in the job's JSON report)

**`0x348BB716bc4378560cD269F4A039aba957E24d1B` on Ethereum (1)**: **stop**

checked at block 26626626 · signed (verify: POST the answer to https://safetocall.xyz/v1/verify)

- business logic / economic bugs in the code (this is not an audit)
- role-based permissions (AccessControl roles, custom modifiers) are not enumerated; only owner()/admin/Safe/timelock interfaces
- security of the keys behind the authority (multisig signers, deployer keys, off-chain infrastructure)
- contracts this contract calls (dependencies, oracles, external hooks) are not checked recursively
- front-end / phishing / approval risks of the transaction you are about to send
- timelock: that execute() really honours the reported delay is inferred from the interface, not proven (only the delay setter is simulated)
- queued changes outside SafeToCall's watch scope (radar covers OZ/Compound/DSPause/governor timelocks of watched assets on chains 1,42161,8453,10,137,56; this contract's own queue is read on demand when its owner/admin chain, roles, pointer…
- token: traps the owner can switch on AFTER you buy (blacklisting a buyer later, raising the tax later) are only visible as owner powers, not simulated
- token: sells were tested on the main WETH/ETH pool; larger sells, other pools, quote tokens and aggregators were not tested
- token: holder concentration and LP lock end dates are not read
- token: main pool holds &lt; 0.001 WETH: WETH amounts and round-trip loss in the simulations are not meaningful
- token: sells by recent buyers were tested on a sample of wallets; other holders, contract wallets and larger sells were not tested
- …and 3 more (in the job's JSON report)

</details>

<sub>Mode: demo addresses only (/v1/sample) · cap 10 addresses per run · fails on: stop. SafeToCall reads public chain data before a transaction; it is not an audit. "no flags found" covers the checks that ran: read not_checked. Sent to SafeToCall: chain id and address, nothing else.</sub>
