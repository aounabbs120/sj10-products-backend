// deploy-products.cjs
// 1-Click Auto Deploy for SJ10 Product Backend (Local Git Push + SSH p1 & p2 ./update.sh)
// Run:
//   node deploy-products.cjs                 (Auto push if changes + deploy p1 & p2)
//   node deploy-products.cjs "my message"    (Custom git commit message + deploy p1 & p2)
//   node deploy-products.cjs --no-push       (Skip git push, only run ./update.sh on p1 & p2)
//   node deploy-products.cjs --only=p1       (Deploy only p1)
//   node deploy-products.cjs --only=p2       (Deploy only p2)

const { spawnSync, execSync } = require('child_process');
const path = require('path');

// ---- SETTINGS (Yahan agar server naam ya path change ho to edit kar dein) ----
const LOCAL_DIR = __dirname;
const REMOTE_PATH = '~/sj10-products-backend';
const SERVERS = ['p1', 'p2'];
// -----------------------------------------------------------------------------

const args = process.argv.slice(2);
const skipPush = args.includes('--no-push');
const onlyArg = args.find((a) => a.startsWith('--only='));
const onlyServer = onlyArg ? onlyArg.split('=')[1].trim() : null;
const commitMsgArg = args.find((a) => !a.startsWith('--'));
const commitMsg = commitMsgArg || 'deploy: update product backend';

const targetServers = onlyServer ? [onlyServer] : SERVERS;

const line = () => console.log('====================================================');
const nowSec = () => Date.now();

function runStep(cmd, cmdArgs, cwd = LOCAL_DIR) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd,
    stdio: 'inherit',
    shell: false
  });
  return {
    ok: res.status === 0 && !res.error,
    code: res.status,
    error: res.error ? res.error.message : null
  };
}

function hasUncommittedChanges() {
  try {
    const out = execSync('git status --porcelain', { cwd: LOCAL_DIR, encoding: 'utf8' }).trim();
    return out.length > 0;
  } catch (e) {
    return false;
  }
}

line();
console.log('🚀 SJ10 PRODUCT BACKEND — 1-CLICK AUTO DEPLOY');
console.log('Local Folder :', LOCAL_DIR);
console.log('Servers      :', targetServers.join(', '));
console.log('Remote Path  :', REMOTE_PATH);
line();

// 1. LOCAL GIT COMMIT & PUSH (Optional)
if (!skipPush) {
  console.log('\n[STEP 1] Checking local git changes...');
  if (hasUncommittedChanges()) {
    console.log('📦 Changes mil gaye — committing & pushing to GitHub...');
    const addRes = runStep('git', ['add', '-A']);
    if (!addRes.ok) {
      console.error('❌ [ERROR] git add failed! Deploy roka ja raha hai.');
      process.exit(1);
    }
    const comRes = runStep('git', ['commit', '-m', commitMsg]);
    if (!comRes.ok) {
      console.error('❌ [ERROR] git commit failed! Deploy roka ja raha hai.');
      process.exit(1);
    }
    const pushRes = runStep('git', ['push']);
    if (!pushRes.ok) {
      console.error('❌ [ERROR] git push failed! Internet/GitHub check karein.');
      process.exit(1);
    }
    console.log('✅ Local changes GitHub par push ho gaye!');
  } else {
    console.log('ℹ️ Koi naya uncommitted change nahi — seedha servers update kar rahe hain...');
  }
} else {
  console.log('\n[STEP 1] --no-push flag detected (Git push skipped).');
}

// 2. REMOTE SSH DEPLOY (p1, p2 sequentially with live logs & per-server error isolation)
const results = [];

for (const server of targetServers) {
  console.log('\n');
  line();
  console.log(`🔄 [DEPLOYING] Server: ${server}  -->  ${REMOTE_PATH}/update.sh`);
  line();

  const started = nowSec();
  const remoteCmd = `set -e; cd ${REMOTE_PATH} && chmod +x ./update.sh 2>/dev/null || true; ./update.sh`;

  const res = runStep('ssh', [
    '-o', 'ConnectTimeout=12',
    '-o', 'ServerAliveInterval=15',
    '-o', 'ServerAliveCountMax=3',
    server,
    remoteCmd
  ]);

  const elapsedSec = ((nowSec() - started) / 1000).toFixed(1);

  if (res.ok) {
    console.log(`\n✅ [${server}] UPDATE SUCCESSFUL (${elapsedSec}s)`);
    results.push({ server, ok: true, elapsedSec, reason: 'OK' });
  } else {
    const reason = res.error || `Exit Code ${res.code}`;
    console.error(`\n❌ [${server}] DEPLOY FAILED (${elapsedSec}s) — Reason: ${reason}`);
    results.push({ server, ok: false, elapsedSec, reason });
  }
}

// 3. FINAL SUMMARY
console.log('\n');
line();
console.log('📊 FINAL DEPLOY SUMMARY');
line();
let failedCount = 0;
for (const r of results) {
  if (r.ok) {
    console.log(`  ✅ ${r.server.padEnd(6)} : SUCCESS  (${r.elapsedSec}s)`);
  } else {
    failedCount++;
    console.log(`  ❌ ${r.server.padEnd(6)} : FAILED   (${r.elapsedSec}s)  -->  ${r.reason}`);
  }
}
line();

if (failedCount > 0) {
  console.error(`\n⚠️ ${failedCount} server(s) mein issue aaya — upar ka log dekh lein!\n`);
  process.exit(1);
}

console.log('\n🎉 ALL SERVERS UPDATED SUCCESSFULLY!\n');
process.exit(0);