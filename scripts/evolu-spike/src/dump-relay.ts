// Dumps the relay sqlite schema + row counts as wipe-recovery evidence.
import { DatabaseSync } from "node:sqlite";

const dbPath = "/tmp/evolu-spike-relay-data/evolu-spike-relay.db";

const db = new DatabaseSync(dbPath, { readOnly: true });

const tables = db
  .prepare("select name from sqlite_master where type='table' order by name")
  .all();
console.log("relay tables:", tables.map((t) => t.name).join(", "));

for (const t of tables) {
  const name = String(t.name);
  if (name.startsWith("sqlite_")) {
    continue;
  }
  const cols = db.prepare(`pragma table_info('${name}')`).all();
  const ddl = db
    .prepare("select sql from sqlite_master where name = ?")
    .get(name);
  console.log(`\n== ${name} ==`);
  console.log(String(ddl?.sql ?? "(no ddl)"));
  const count = db.prepare(`select count(*) as n from "${name}"`).get();
  console.log("rows:", String(count?.n));
}

const msgSample = db.prepare("select * from evolu_message limit 1").get();
if (msgSample) {
  const { change } = msgSample;
  console.log(
    "\nevolu_message.change is blob:",
    change instanceof Uint8Array,
    "length:",
    change instanceof Uint8Array ? change.length : 0
  );
}
