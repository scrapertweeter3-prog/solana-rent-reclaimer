import { scan, buildTx, feeLamports, RPCS, FEE_WALLET, LAMPORTS_PER_SOL } from './app.js';

const $ = (id) => document.getElementById(id);
let state = { owner: null, empty: [], total: 0, fee: 0, wallet: null };

function short(a, n = 4) { return a.length > 2 * n + 3 ? a.slice(0, n) + '...' + a.slice(-n) : a; }
function sol(l) { return (l / LAMPORTS_PER_SOL).toFixed(6).replace(/0+$/, '').replace(/\.$/, ''); }

function setStatus(t, cls) {
  const el = $('status');
  el.textContent = t;
  el.className = 'status ' + (cls || '');
}

async function detectWallet() {
  const w = window.solana || (window.phantom && window.phantom.solana) || (window.backpack && window.backpack.solana) || window.glow || null;
  if (w && w.connect) { state.wallet = w; return w; }
  return null;
}

async function connect() {
  const w = await detectWallet();
  if (!w) {
    $('manual').hidden = false;
    setStatus('No browser wallet found. Paste a wallet address to scan, or install Phantom/Solflare and reload.', 'warn');
    return;
  }
  try {
    const res = await w.connect();
    const pub = (res && res.publicKey ? res.publicKey.toString() : w.publicKey.toString());
    state.owner = pub;
    $('addr').value = pub;
    setStatus('Wallet connected: ' + short(pub, 6), 'ok');
    await runScan();
  } catch (e) {
    setStatus('Connection declined: ' + (e.message || e), 'warn');
  }
}

async function runScan() {
  const raw = $('addr').value.trim();
  if (!raw) { setStatus('Enter a wallet address first.', 'warn'); return; }
  let owner;
  try { owner = new PublicKeyLite(raw); } catch (e) { setStatus('That does not look like a Solana address.', 'warn'); return; }
  setStatus('Scanning token accounts...', '');
  $('result').hidden = true;
  try {
    const r = await scan(raw);
    state.owner = raw; state.empty = r.empty; state.total = r.totalLamports; state.fee = r.fee;
    $('tokenCount').textContent = r.all;
    $('emptyCount').textContent = r.empty.length;
    $('recoverSol').textContent = sol(r.totalLamports) + ' SOL';
    $('feeSol').textContent = sol(r.fee) + ' SOL';
    $('netSol').textContent = sol(r.totalLamports - r.fee) + ' SOL';
    const list = $('list');
    list.innerHTML = '';
    r.empty.slice(0, 25).forEach(a => {
      const li = document.createElement('li');
      li.innerHTML = '<code>' + short(a.pubkey, 6) + '</code> <span>0</span> <em>' + short(a.mint, 5) + '</em>';
      list.appendChild(li);
    });
    if (r.empty.length > 25) {
      const li = document.createElement('li');
      li.textContent = '+ ' + (r.empty.length - 25) + ' more empty accounts';
      list.appendChild(li);
    }
    $('result').hidden = false;
    if (r.empty.length === 0) {
      setStatus('No empty token accounts found. Nothing to reclaim in this wallet.', 'ok');
      $('buildBtn').hidden = true;
    } else {
      setStatus(r.empty.length + ' empty token accounts found. ' + sol(r.totalLamports) + ' SOL is claimable.', 'ok');
      $('buildBtn').hidden = false;
    }
  } catch (e) {
    setStatus('Scan failed: ' + (e.message || e).slice(0, 200), 'warn');
  }
}

function PublicKeyLite(s) {
  if (typeof s !== 'string' || s.length < 32 || s.length > 44) throw new Error('bad');
  return s;
}

async function build() {
  if (!state.empty.length) { setStatus('Run a scan first.', 'warn'); return; }
  setStatus('Building one transaction...', '');
  try {
    const { tx } = await buildTx(state.owner, state.empty, FEE_WALLET);
    // serialize as a legacy tx (no signing yet)
    const msg = tx.serializeMessage({ requireAllSignatures: false, verifySignatures: false });
    const bs58 = (m) => {
      const A = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
      let n = 0n; for (const b of m) n = (n << 8n) + BigInt(b);
      let out = ''; while (n > 0n) { out = A[Number(n % 58n)] + out; n /= 58n; }
      for (const b of m) { if (b === 0) out = '1' + out; else break; }
      return out;
    };
    window.__reclaimTx = tx;
    $('txBox').value = bs58(msg);
    $('txWrap').hidden = false;
    if (state.wallet && state.wallet.signAndSendTransaction) {
      $('sendBtn').hidden = false;
    }
    setStatus('Transaction built for ' + state.empty.length + ' accounts. Sign it in your wallet to get the SOL back.', 'ok');
  } catch (e) {
    setStatus('Build failed: ' + (e.message || e).slice(0, 200), 'warn');
  }
}

async function send() {
  if (!state.wallet || !window.__reclaimTx) { setStatus('Connect a wallet first.', 'warn'); return; }
  try {
    setStatus('Waiting for wallet signature...', '');
    const sig = await state.wallet.signAndSendTransaction(window.__reclaimTx);
    setStatus('Sent: https://solscan.io/tx/' + (sig.signature || sig), 'ok');
  } catch (e) {
    setStatus('Send failed: ' + (e.message || e).slice(0, 200), 'warn');
  }
}

$('connectBtn').addEventListener('click', connect);
$('scanBtn').addEventListener('click', runScan);
$('buildBtn').addEventListener('click', build);
$('sendBtn').addEventListener('click', send);
$('copyBtn').addEventListener('click', () => {
  navigator.clipboard && navigator.clipboard.writeText($('txBox').value);
  setStatus('Transaction message copied.', 'ok');
});

// Deep link: ?wallet=<address> prefills the field and scans.
(function () {
  try {
    const p = new URLSearchParams(location.search);
    const w = (p.get('wallet') || p.get('addr') || '').trim();
    if (w) { const m = $('manual'); if (m) m.hidden = false; $('addr').value = w; runScan(); }
  } catch (e) {}
})();
