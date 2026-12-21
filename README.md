# Vaultline Reclaim

Solana rent reclaimer prototype.

Empty SPL token accounts still hold 0.00203928 SOL of rent. This tool scans a wallet's
SPL token accounts, lists the ones with a zero balance, and builds the closeAccount
transaction that returns the rent to the owner. A service fee (20% of the SOL
recovered) is added as a plain SystemProgram transfer in the same transaction, so the
fee is only paid when the reclaim succeeds.

Status: prototype (scan + close-instruction builder). Devnet tested.

## Files
- reclaim.js: scans token accounts via getTokenAccountsByOwner (SPL Token program),
  filters tokenAmount.amount === "0", builds closeAccount instructions + fee transfer.

Not financial advice. No custody: keys never leave the wallet.
