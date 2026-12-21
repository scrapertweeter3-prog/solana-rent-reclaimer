import {
  Connection, PublicKey, Transaction, SystemProgram, LAMPORTS_PER_SOL
} from '@solana/web3.js';
import { createCloseAccountInstruction, TOKEN_PROGRAM_ID } from '@solana/spl-token';

// Fee wallet (Vaultline persona wallet, 20% of recovered rent taken in the same tx)
export const FEE_WALLET = 'tefXZ373CaTtBRvmJhErwkbkteyzcwS16char99d1yE';
export const FEE_BPS = 2000;

// Keyless public RPCs with open CORS (verified 12/21/26 r104, see README)
export const RPCS = [
  'https://solana.api.pocket.network',
  'https://api.uniblock.dev/uni/v1/json-rpc?chainId=solana',
  'https://solana.dad',
  'https://rpc.public.crouton.digital/mainnet/solana'
];

export function feeLamports(recovered) { return Math.floor(recovered * FEE_BPS / 10000); }

let rpcIdx = 0;
async function rpc(method, params) {
  let lastErr;
  for (let i = 0; i < RPCS.length; i++) {
    const url = RPCS[(rpcIdx + i) % RPCS.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      if (!r.ok) throw new Error(url + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 200));
      rpcIdx = (rpcIdx + i) % RPCS.length;
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

export async function scan(ownerStr) {
  const owner = new PublicKey(ownerStr);
  const res = await rpc('getTokenAccountsByOwner', [
    owner.toBase58(),
    { programId: TOKEN_PROGRAM_ID.toBase58() },
    { encoding: 'jsonParsed', commitment: 'confirmed' }
  ]);
  const empty = [];
  let total = 0, nonzero = 0;
  for (const v of res.value) {
    const info = v.account.data.parsed.info;
    if (info.tokenAmount.amount === '0') {
      empty.push({ pubkey: v.pubkey, lamports: v.account.lamports, mint: info.mint });
      total += v.account.lamports;
    } else nonzero++;
  }
  return { all: res.value.length, empty, nonzero, totalLamports: total, fee: feeLamports(total) };
}

export async function buildTx(ownerStr, empty, feeWallet = FEE_WALLET) {
  const owner = new PublicKey(ownerStr);
  const tx = new Transaction();
  let recovered = 0;
  for (const a of empty) {
    tx.add(createCloseAccountInstruction(new PublicKey(a.pubkey), owner, owner));
    recovered += a.lamports;
  }
  const fee = feeLamports(recovered);
  if (fee > 0) tx.add(SystemProgram.transfer({
    fromPubkey: owner, toPubkey: new PublicKey(feeWallet), lamports: fee
  }));
  const bh = await rpc('getLatestBlockhash', [{ commitment: 'confirmed' }]);
  tx.recentBlockhash = bh.value.blockhash;
  tx.feePayer = owner;
  return { tx, fee, recovered };
}

export { LAMPORTS_PER_SOL };
