// Schema assembly. unknownEventHandling defaults to { strategy: 'warn' }.
import { makeSchema, State } from "@livestore/livestore";

import { events } from "./events.ts";
import { materializers } from "./materializers.ts";
import { tables } from "./tables.ts";

const state = State.SQLite.makeState({ materializers, tables });

export const schema = makeSchema({
  events,
  state,
});
