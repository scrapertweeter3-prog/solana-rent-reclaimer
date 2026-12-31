import { scanDust, fetchPrices, quoteLeg, swapInstructions, buildLegTx, makeConn, LAMPORTS_PER_SOL, FEE_BPS } from './dust.js';

const $ = (id) => document.getElementById(id);
let state = { owner: null, positions: [], empty: [], txs: [], wallet: null, solUsd: 0 };
const MAX_LEGS = 12;

function short(a, n = 5) { return a && a.length > 2 * n + 3 ? a.slice(0, n) + '...' + a.slice(-n) : (a || ''); }
function fmtUsd(v) { return (v === null || v === undefined) ? 'n/a' : '$' + Number(v).toFixed(4); }
function setStatus(t, cls) { const el = $('status'); el.textContent = t; el.className = 'status ' + (cls || ''); }

async function detectWallet() {
  const w = window.solana || (window.phantom && window.phantom.solana) || (window.backpack && window.backpack.solana) || window.glow || null;
  if (w && w.connect) { state.wallet = w; return w; }
  return null;
}

async function connect() {
  const w = await detectWallet();
  if (!w) { setStatus('No browser wallet found. Paste a wallet address to scan, or install Phantom/Solflare and reload.', 'warn'); return; }
  try {
    const res = await w.connect();
    const pub = (res && res.publicKey ? res.publicKey.toString() : w.publicKey.toString());
    state.owner = pub;
    $('addr').value = pub;
    setStatus('Wallet connected: ' + short(pub, 6), 'ok');
    await runScan();
  } catch (e) { setStatus('Connection declined: ' + (e.message || e), 'warn'); }
}

function renderTable(rows) {
  const tb = $('rows');
  tb.innerHTML = '';
  rows.forEach((r) => {
    const tr = document.createElement('tr');
    tr.innerHTML = '<td><code>' + short(r.mint, 6) + '</code></td><td>' + r.uiAmount + '</td><td>' + fmtUsd(r.usd) + '</td>' +
      '<td>' + (r.route === 'no route' ? 'no route' : (r.route || 'ready')) + '</td>';
    tb.appendChild(tr);
  });
}

async function runScan() {
  const raw = $('addr').value.trim();
  if (!raw || raw.length < 32 || raw.length > 44) { setStatus('Enter a valid Solana wallet address first.', 'warn'); return; }
  state.owner = raw;
  setStatus('Scanning token accounts...', '');
  $('result').hidden = true;
  $('listWrap').hidden = true;
  try {
    const r = await scanDust(raw);
    state.positions = r.positions; state.empty = r.empty;
    $('tokenCount').textContent = r.totalAccounts;
    $('dustCount').textContent = '...';
    $('dustValue').textContent = '...';
    $('feeSol').textContent = '...';
    $('netUsd').textContent = '...';
    $('result').hidden = false;
    const prices = await fetchPrices(r.positions.map((p) => p.mint));
    state.solUsd = prices['So11111111111111111111111111111111111111112']?.usdPrice || 0;
    const valued = r.positions.map((p) => {
      const px = prices[p.mint]?.usdPrice;
      return { ...p, usd: px == null ? null : px * Number(p.uiAmount) };
    });
    // dust = priced positions worth <= $1 each (or single-token dust); skip big bags
    const dust = valued.filter((p) => p.usd != null && p.usd > 0.0003 && p.usd <= 1).sort((a, b) => b.usd - a.usd);
    state.dust = dust;
    const total = dust.reduce((s, p) => s + p.usd, 0);
    $('dustCount').textContent = dust.length;
    $('dustValue').textContent = fmtUsd(total);
    const feeSol = (total / (state.solUsd || 1)) * FEE_BPS / 10000;
    $('feeSol').textContent = (state.solUsd ? feeSol.toFixed(6) + ' SOL' : fmtUsd(total * FEE_BPS / 10000));
    $('netUsd').textContent = fmtUsd(total * (1 - FEE_BPS / 10000));
    $('unpriced').textContent = valued.filter((p) => p.usd == null).length + ' unpriced';
    renderTable(dust.slice(0, 30));
    $('listWrap').hidden = false;
    setStatus(dust.length ? (dust.length + ' dust balances found, worth about ' + fmtUsd(total) + ' in SOL. Up to ' + MAX_LEGS + ' are sold per run (one signed transaction each).') : 'No priced dust balances found in this wallet. Empty token accounts can be closed in the rent reclaimer.', dust.length ? 'ok' : '');
    $('buildBtn').disabled = dust.length === 0;
  } catch (e) {
    setStatus('Scan failed: ' + (e.message || e).slice(0, 200), 'warn');
  }
}

async function build() {
  if (!state.dust || !state.dust.length) { setStatus('Scan a wallet with dust first.', 'warn'); return; }
  const legs = state.dust.slice(0, MAX_LEGS);
  const txs = [];
  setStatus('Quoting dust -> SOL through Jupiter...', '');
  for (const d of legs) {
    try {
      const q = await quoteLeg(d.mint, d.amountRaw);
      const si = await swapInstructions(state.owner, q);
      txs.push({ mint: d.mint, usd: d.usd, outLamports: q.outAmount, account: d.pubkey, program: d.program, si, closeAccount: true });
      setStatus('Quoted ' + txs.length + '/' + legs.length + ' legs...', '');
    } catch (e) {
      d.route = (String(e.message || e).includes('HTTP 429') ? 'rate limited, retry' : 'no route');
    }
    await new Promise((r) => setTimeout(r, 350));
    renderTable(state.dust.slice(0, 30));
  }
  state.txs = txs;
  if (!txs.length) { setStatus('No dust leg had a Jupiter route right now. Try again in a minute.', 'warn'); return; }
  $('sendBtn').disabled = false;
  $('sendBtn').hidden = false;
  setStatus(txs.length + ' legs quoted. Click Sign and send to process them one at a time (one wallet prompt each).', 'ok');
}

async function send() {
  if (!state.txs.length) { setStatus('Build the transactions first.', 'warn'); return; }
  const w = state.wallet || await detectWallet();
  if (!w) { setStatus('Connect a wallet (Phantom / Solflare / Backpack / Glow) to sign.', 'warn'); return; }
  const log = $('txlog');
  log.innerHTML = '';
  let sent = 0, failed = 0;
    for (const leg of state.txs) {
    const li = document.createElement('li');
    li.textContent = short(leg.mint, 6) + ' building tx...';
    log.appendChild(li);
    try {
      const { vtx } = await buildLegTx(state.owner, leg, makeConn());
      let sig;
      if (w.signAndSendTransaction) {
        const res = await w.signAndSendTransaction(vtx);
        sig = res && res.signature ? res.signature : (res && res.signature === undefined ? res : res);
      } else if (w.signTransaction) {
        const signed = await w.signTransaction(vtx);
        sig = await rpc('sendTransaction', [b64(signed.serialize()), { encoding: 'base64', skipPreflight: false, maxRetries: 2 }]);
      }
      li.innerHTML = '<span class="ok">sent</span> <code>' + short(String(sig), 6) + '</code> <a href="https://solscan.io/tx/' + sig + '" target="_blank" rel="noopener">solscan</a>';
      sent++;
    } catch (e) {
      li.innerHTML = '<span class="warn">failed</span> ' + short(String(e.message || e), 10);
      failed++;
    }
    await new Promise((r) => setTimeout(r, 900));
  }
  setStatus(sent + ' transactions sent, ' + failed + ' failed. Refresh to rescan the wallet.', sent ? 'ok' : 'warn');
}

async function rpc(method, params) {
  const r = await fetch('https://solana.api.pocket.network', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
  });
  const j = await r.json();
  if (j.error) throw new Error(JSON.stringify(j.error).slice(0, 160));
  return j.result;
}
function b64(u8) {
  let s = ''; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]);
  return btoa(s);
}

$('connectBtn').addEventListener('click', connect);
$('scanBtn').addEventListener('click', runScan);
$('buildBtn').addEventListener('click', build);
$('sendBtn').addEventListener('click', send);

// Deep link: ?wallet=<address> prefills the field and scans.
(function () {
  try {
    const p = new URLSearchParams(location.search);
    const w = (p.get('wallet') || p.get('addr') || '').trim();
    if (w) { const a = document.getElementById('addr'); if (a) a.value = w; if (typeof runScan === 'function') runScan(); }
  } catch (e) {}
})();
