// Vaultline Reclaim prototype: find empty SPL token accounts and build closeAccount txs.
import { Connection, PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL } from '@solana/web3.js';
import { createCloseAccountInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';

export const RENT_LAMPORTS = 2039280; // rent-exempt minimum for a token account
export const FEE_BPS = 2000; // 20% of recovered rent

export function feeLamports(recoveredLamports) {
  return Math.floor(recoveredLamports * FEE_BPS / 10000);
}

export async function scanEmpty(connection, owner) {
  const res = await connection.getTokenAccountsByOwner(new PublicKey(owner), { programId: TOKEN_PROGRAM_ID }, 'confirmed');
  const out = [];
  for (const { pubkey, account } of res.value) {
    const info = account.data && account.data.parsed && account.data.parsed.info;
    if (info && info.tokenAmount && info.tokenAmount.amount === '0') {
      out.push({ pubkey: pubkey.toBase58(), lamports: account.lamports });
    }
  }
  return out;
}

export function buildCloseTx(owner, emptyAccounts, feeWallet) {
  const tx = new Transaction();
  let recovered = 0;
  for (const a of emptyAccounts) {
    tx.add(createCloseAccountInstruction(new PublicKey(a.pubkey), new PublicKey(owner), new PublicKey(owner)));
    recovered += a.lamports || RENT_LAMPORTS;
  }
  if (feeWallet) tx.add(SystemProgram.transfer({ fromPubkey: new PublicKey(owner), toPubkey: new PublicKey(feeWallet), lamports: feeLamports(recovered) }));
  return { tx, recovered, fee: feeLamports(recovered) };
}
