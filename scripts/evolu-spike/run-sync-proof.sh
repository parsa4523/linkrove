#!/bin/bash
# Deliverable 1: relay + two-client sync + wipe recovery.
set -euo pipefail
cd "$(dirname "$0")"

DATA=/tmp/evolu-spike-sync
RELAY_DATA=/tmp/evolu-spike-relay-data
EVIDENCE=evidence/01-sync-proof.log
mkdir -p evidence
: > "$EVIDENCE"

log() { echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $*" | tee -a "$EVIDENCE"; }

cleanup() {
  [[ -n "${RELAY_PID:-}" ]] && kill "$RELAY_PID" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup EXIT

rm -rf "$DATA" "$RELAY_DATA"
mkdir -p "$DATA"

log "step1 start relay"
EVOLU_SPIKE_DATA_DIR=$RELAY_DATA /opt/homebrew/bin/node src/relay.ts > evidence/relay-run1.log 2>&1 &
RELAY_PID=$!
for i in $(seq 1 50); do
  curl -s -o /dev/null "http://127.0.0.1:49873/health" && break
  sleep 0.2
done
curl -s "http://127.0.0.1:49873/health" | tee -a "$EVIDENCE"; echo >> "$EVIDENCE"

log "step2 A-init (creates owner, inserts 51 rows, writes mnemonic)"
/opt/homebrew/bin/node src/sync-proof.ts A-init > evidence/sync-A-init.log 2>&1 &
A_PID=$!
# A stays alive 25s; B boots as soon as the sentinel marker exists.
for i in $(seq 1 100); do
  [[ -f $DATA/state/sentinel.json ]] && break
  sleep 0.2
done
[[ -f $DATA/state/sentinel.json ]] || { log "FAIL sentinel never written"; tail -5 evidence/sync-A-init.log | tee -a "$EVIDENCE"; exit 3; }

log "step3 B-init (joins via mnemonic, waits for sentinel + 51 rows)"
/opt/homebrew/bin/node src/sync-proof.ts B-init 2>&1 | tee -a "$EVIDENCE"
B_RC=${PIPESTATUS[0]}
[[ $B_RC == 0 ]] || { log "FAIL B-init rc=$B_RC"; tail -5 evidence/sync-B-init.log 2>/dev/null | tee -a "$EVIDENCE"; exit 3; }

log "step4 stop relay"
kill "$RELAY_PID"
wait "$RELAY_PID" 2>/dev/null || true
RELAY_PID=""
ls -la "$RELAY_DATA" | tee -a "$EVIDENCE"

log "step5 delete relay db, restart relay"
rm -f "$RELAY_DATA/evolu-spike-relay.db"*
EVOLU_SPIKE_DATA_DIR=$RELAY_DATA /opt/homebrew/bin/node src/relay.ts > evidence/relay-run2.log 2>&1 &
RELAY_PID=$!
for i in $(seq 1 50); do
  curl -s -o /dev/null "http://127.0.0.1:49873/health" && break
  sleep 0.2
done
curl -s "http://127.0.0.1:49873/health" | tee -a "$EVIDENCE"; echo >> "$EVIDENCE"

log "step6 A-verify and B-verify (fresh processes, same mnemonic)"
/opt/homebrew/bin/node src/sync-proof.ts A-verify 2>&1 | tee -a "$EVIDENCE"
/opt/homebrew/bin/node src/sync-proof.ts B-verify 2>&1 | tee -a "$EVIDENCE"

log "step7 dump relay sqlite schema (proof of stored shape)"
/opt/homebrew/bin/node src/dump-relay.ts 2>&1 | tee -a "$EVIDENCE"

log "DONE run-sync-proof"
