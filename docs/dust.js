// Vaultline Dust: find dust SPL token balances, value them, and build ONE
// versioned transaction per batch that sells each one to SOL via Jupiter and
// pays a 20% success fee to the Vaultline fee wallet in the same tx.
import {
  Connection, PublicKey, TransactionMessage, VersionedTransaction,
  SystemProgram, LAMPORTS_PER_SOL
} from '@solana/web3.js';
import { createCloseAccountInstruction, TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID } from '@solana/spl-token';

export const FEE_WALLET = 'tefXZ373CaTtBRvmJhErwkbkteyzcwS16char99d1yE';
export const FEE_BPS = 2000;
export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export const JUP = 'https://lite-api.jup.ag';

export const RPCS = [
  'https://solana.api.pocket.network',
  'https://api.uniblock.dev/uni/v1/json-rpc?chainId=solana',
  'https://solana.dad'
];

let rpcIdx = 0;
async function rpc(method, params, timeoutMs = 40000) {
  let lastErr;
  for (let i = 0; i < RPCS.length; i++) {
    const url = RPCS[(rpcIdx + i) % RPCS.length];
    try {
      const r = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
      });
      if (!r.ok) throw new Error(url + ' HTTP ' + r.status);
      const j = await r.json();
      if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 200));
      rpcIdx = (rpcIdx + i) % RPCS.length;
      return j.result;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function jfetch(url, opts, tries = 4) {
  let last;
  for (let a = 0; a < tries; a++) {
    try {
      const r = await fetch(url, opts);
      if (r.status === 429) { last = new Error('rate limited'); await sleep(1200 * (a + 1)); continue; }
      if (!r.ok) throw new Error(url + ' HTTP ' + r.status + ' ' + (await r.text()).slice(0, 120));
      return await r.json();
    } catch (e) { last = e; await sleep(600 * (a + 1)); }
  }
  throw last;
}

export function feeLamports(recovered) { return Math.floor(recovered * FEE_BPS / 10000); }

// Scan both SPL Token and Token-2022 accounts. Returns non-zero positions and empty (closable) accounts.
export async function scanDust(ownerStr) {
  const owner = new PublicKey(ownerStr);
  const out = { positions: [], empty: [], totalAccounts: 0, rpcError: null };
  for (const pid of [TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID]) {
    let res;
    try {
      res = await rpc('getTokenAccountsByOwner', [
        owner.toBase58(),
        { programId: pid.toBase58() },
        { encoding: 'jsonParsed', commitment: 'confirmed' }
      ]);
    } catch (e) {
      out.rpcError = (e.message || String(e)).slice(0, 180);
      continue;
    }
    out.totalAccounts += res.value.length;
    for (const v of res.value) {
      const info = v.account.data.parsed.info;
      const amt = info.tokenAmount.amount;
      if (amt === '0') {
        out.empty.push({ pubkey: v.pubkey, lamports: v.account.lamports, mint: info.mint, program: pid.toBase58() });
      } else {
        out.positions.push({
          pubkey: v.pubkey, lamports: v.account.lamports, mint: info.mint,
          amountRaw: amt, uiAmount: info.tokenAmount.uiAmountString || String(info.tokenAmount.uiAmount || '0'),
          decimals: info.tokenAmount.decimals, program: pid.toBase58()
        });
      }
    }
  }
  return out;
}

// USD prices + SOL price in one place (Jupiter price v3, no key).
export async function fetchPrices(mints) {
  const prices = {};
  const uniq = Array.from(new Set(mints.concat([SOL_MINT])));
  for (let i = 0; i < uniq.length; i += 40) {
    const batch = uniq.slice(i, i + 40);
    try {
      const d = await jfetch(`${JUP}/price/v3?ids=${batch.join(',')}`, { headers: { accept: 'application/json' } });
      Object.assign(prices, d);
    } catch (e) { /* leave unpriced */ }
    await sleep(250);
  }
  return prices;
}

export async function quoteLeg(mint, amountRaw) {
  const url = `${JUP}/swap/v1/quote?inputMint=${mint}&outputMint=${SOL_MINT}&amount=${amountRaw}&slippageBps=200`;
  const q = await jfetch(url, { headers: { accept: 'application/json' } }, 3);
  if (!q || q.error || !q.outAmount || q.outAmount === '0') throw new Error('no route');
  return q;
}

export async function swapInstructions(ownerStr, quote) {
  const body = { quoteResponse: quote, userPublicKey: ownerStr, wrapAndUnwrapSol: true, dynamicComputeUnitLimit: true };
  const si = await jfetch(`${JUP}/swap/v1/swap-instructions`, {
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
    body: JSON.stringify(body)
  }, 3);
  if (si.error) throw new Error(String(si.error).slice(0, 160));
  if (!si.swapInstruction) throw new Error('no swap instruction');
  return si;
}

function toIx(x) {
  return {
    programId: new PublicKey(x.programId),
    keys: x.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: !!a.isSigner, isWritable: !!a.isWritable })),
    data: Uint8Array.from(atob(x.data), (c) => c.charCodeAt(0))
  };
}

// Build ONE v0 transaction for ONE leg: swap dust -> SOL, close the emptied token
// account (rent back to owner), and pay 20% of the SOL proceeds to the fee wallet.
export async function buildLegTx(ownerStr, leg, connection) {
  const owner = new PublicKey(ownerStr);
  const ixs = [];
  const si = leg.si;
  for (const x of (si.computeBudgetInstructions || [])) ixs.push(toIx(x));
  for (const x of (si.setupInstructions || [])) ixs.push(toIx(x));
  ixs.push(toIx(si.swapInstruction));
  if (si.cleanupInstruction) ixs.push(toIx(si.cleanupInstruction));
  if (leg.closeAccount && leg.program === TOKEN_PROGRAM_ID.toBase58()) {
    ixs.push(createCloseAccountInstruction(new PublicKey(leg.account), owner, owner));
  }
  const outLamports = Number(leg.outLamports);
  const fee = feeLamports(outLamports);
  if (fee > 0) ixs.push(SystemProgram.transfer({ fromPubkey: owner, toPubkey: new PublicKey(FEE_WALLET), lamports: fee }));

  const alts = [];
  for (const a of (si.addressLookupTableAddresses || [])) {
    try {
      const acc = await connection.getAddressLookupTable(new PublicKey(a));
      if (acc && acc.value) alts.push(acc.value);
    } catch (e) { /* skip */ }
  }
  const bh = await connection.getLatestBlockhash('confirmed');
  const msg = new TransactionMessage({ payerKey: owner, recentBlockhash: bh.blockhash, instructions: ixs }).compileToV0Message(alts);
  const vtx = new VersionedTransaction(msg);
  return { vtx, fee, outLamports, alts: alts.length, ixs: ixs.length, bytes: vtx.serialize().length };
}

// Kept for callers that still pass an array: builds one tx per leg.
export async function buildBatch(ownerStr, legs, connection) {
  const txs = [];
  for (const leg of legs) txs.push(await buildLegTx(ownerStr, leg, connection));
  return { txs };
}

// Connection helper for transaction building (ALT lookups + blockhash).
export function makeConn() {
  return new Connection(RPCS[0], 'confirmed');
}

export { LAMPORTS_PER_SOL };
