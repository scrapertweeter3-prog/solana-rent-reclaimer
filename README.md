# Vaultline Reclaim

**Live app: https://scrapertweeter3-prog.github.io/solana-rent-reclaimer/**

Every empty SPL token account still holds 0.00203928 SOL of rent. This tool scans a
Solana wallet's SPL token accounts, lists the zero-balance ones, and builds ONE
transaction that closes them all (createCloseAccount) so the rent comes back to the
owner, plus a 20% success-fee transfer to the Vaultline fee wallet in the same
transaction. Fee is only paid if the closes succeed, inside the same atomic tx.

## Fee wallet

`tefXZ373CaTtBRvmJhErwkbkteyzcwS16char99d1yE` (20% of recovered rent, 2000 bps)

## Status: LIVE

- Web app (docs/): scans a pasted address OR a connected browser wallet (Phantom /
  Solflare / Backpack / Glow), shows token count / empty count / recoverable SOL /
  20% fee / net to you, builds the closing transaction, and offers Sign & send in
  wallet.
- Verified on mainnet 12/21/26: 990 token accounts scanned for a test wallet, 8 empty,
  0.014479 SOL recoverable, 0.002896 SOL fee, tx of 9 instructions simulated with
  err null (1110 CU) on https://solana.api.pocket.network.
- Built on @solana/web3.js 1.98.4 + @solana/spl-token 0.4.9, bundled with esbuild.

## Keyless RPCs that work from a browser (open CORS, verified 12/21/26)

| endpoint | status |
|---|---|
| https://solana.api.pocket.network | works, full getTokenAccountsByOwner, CORS reflects origin |
| https://api.uniblock.dev/uni/v1/json-rpc?chainId=solana | works (rate limited per project) |
| https://solana.dad | works for small wallets (512KB response cap) |
| https://rpc.public.crouton.digital/mainnet/solana | CORS *, but no getTokenAccountsByOwner (secondary index off) |
| https://api.mainnet-beta.solana.com | 403 unless Origin is https://solana.com |
| https://solana-rpc.publicnode.com | getTokenAccountsByOwner needs a personal token |

`app.js` tries them in order and falls back on error.

## Files

- docs/index.html + docs/bundle.js: the live app (GitHub Pages from /docs)
- docs/app.js: rpc(), scan(), buildTx(), feeLamports()
- docs/main.js: UI wiring, wallet adapter, base58 unsigned tx display
- backend prototype: reclaim.js (same logic, node)

Not financial advice. No custody: keys never leave the wallet.
