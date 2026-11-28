import { prefs as prefQueries } from "@bookmark/schema/queries";

// AppearancePanel: light / dark / system selector backed by the ui_prefs
// row (useTheme applies the class + keeps state).
import { useEvolu, useQuery } from "../../evolu/store";
import { prefsOf, writePrefs } from "../../lib/ui-prefs";
import type { ThemeSetting } from "../theme/use-theme";

const OPTIONS: readonly {
  readonly label: string;
  readonly value: ThemeSetting;
}[] = [
  { label: "Light", value: "light" },
  { label: "Dark", value: "dark" },
  { label: "System", value: "system" },
];

export const AppearancePanel = () => {
  const evolu = useEvolu();
  const [prefsRow] = useQuery(prefQueries.current());
  const prefs = prefsOf(prefsRow);
  const current = prefs.theme;
  return (
    <section className="flex flex-col gap-3">
      <h2 className="text-ink text-[15px] font-semibold">Appearance</h2>
      <div className="border-line bg-surface flex w-fit items-center gap-1 rounded-full border p-1">
        {OPTIONS.map((option) => (
          <button
            aria-pressed={option.value === current}
            className={`rounded-full px-3.5 py-1.5 text-xs font-medium ${
              option.value === current
                ? "bg-ink text-on-ink"
                : "text-ink-2 hover:bg-ink/5"
            }`}
            key={option.value}
            onClick={() => {
              writePrefs(evolu, prefs, { theme: option.value });
            }}
            type="button"
          >
            {option.label}
          </button>
        ))}
      </div>
    </section>
  );
};
