import { useState, useEffect, type FormEvent } from "react";
import { ArrowDown, ArrowUp, Plus, Save, Trash2 } from "lucide-react";
import {
  request,
  type Category,
  type Draft,
  type Recipe,
  type Version,
  type Schema,
} from "./api";

export type Editing = { recipe?: Recipe; draft: Draft };

const durations = ["s", "min", "h", "d"];
function Field({
  name,
  value,
  set,
  required,
  multi,
  hint,
  numeric,
}: {
  name: string;
  value?: string | null;
  set: (value: string) => void;
  required?: boolean;
  multi?: boolean;
  hint?: string;
  numeric?: boolean;
}) {
  const props = {
    value: value ?? "",
    required,
    placeholder: hint,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
      set(e.target.value),
  };
  return (
    <label>
      {name}
      {multi ? (
        <textarea {...props} />
      ) : (
        <input {...props} inputMode={numeric ? "decimal" : "text"} />
      )}
    </label>
  );
}

function RowButtons({
  index,
  kind,
  move,
  last,
}: {
  index: number;
  kind: string;
  move: (delta: number) => void;
  last: boolean;
}) {
  return (
    <div className="actions">
      <strong>
        {kind} {index + 1}
      </strong>
      <button
        type="button"
        disabled={!index}
        aria-label={"Move " + kind + " " + (index + 1) + " up"}
        onClick={() => move(-1)}
      >
        <ArrowUp />
      </button>
      <button
        type="button"
        disabled={last}
        aria-label={"Move " + kind + " " + (index + 1) + " down"}
        onClick={() => move(1)}
      >
        <ArrowDown />
      </button>
      <button
        type="button"
        aria-label={"Remove " + kind + " " + (index + 1)}
        onClick={() => move(0)}
      >
        <Trash2 />
      </button>
    </div>
  );
}

export function reorder<T>(rows: T[], index: number, delta: number) {
  const copy = rows.slice();
  const [item] = copy.splice(index, 1);
  if (delta) copy.splice(index + delta, 0, item);
  return copy;
}

export function Editor({
  draft,
  recipe,
  categories,
  cancel,
  saved,
}: Editing & {
  categories: Category[];
  cancel: () => void;
  saved: (recipeId: number) => void;
}) {
  const [form, set] = useState(draft);
  const [tags, setTags] = useState(draft.tags?.join(", ") ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dirty = form !== draft || tags !== (draft.tags?.join(", ") ?? "");
  useEffect(() => {
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    if (dirty) window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const ingredients = form.ingredients ?? [];
  const steps = form.steps ?? [];
  const update = (changes: Partial<Draft>) => set({ ...form, ...changes });
  function changeIngredient(i: number, changes: Partial<Schema["Ingredient"]>) {
    update({
      ingredients: ingredients.map((item, k) =>
        k === i ? { ...item, ...changes } : item,
      ),
    });
  }
  function changeStep(i: number, changes: Partial<Schema["Step"]>) {
    update({
      steps: steps.map((item, k) => (k === i ? { ...item, ...changes } : item)),
    });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const body: Draft = {
      ...form,
      tags:
        tags === draft.tags?.join(", ")
          ? draft.tags
          : tags
              .split(",")
              .map((t) => t.trim())
              .filter(Boolean),
      ingredients,
      steps: steps.map((s) => ({
        ...s,
        duration_unit: s.duration ? s.duration_unit || "min" : null,
        temperature_unit: s.temperature ? s.temperature_unit || "F" : null,
      })),
    };
    try {
      if (recipe) {
        const revision = await request<Version>(
          "recipes/" + recipe.id + "/versions",
          { ...body, base_version_no: recipe.version_no },
        );
        saved(revision.recipe_id);
      } else {
        const created = await request<Recipe>("recipes", body);
        saved(created.id);
      }
    } catch (e) {
      setBusy(false);
      setError((e as Error).message);
    }
  }
  return (
    <form onSubmit={submit}>
      <h1>{recipe ? "Edit recipe" : "New recipe"}</h1>
      <p>
        {recipe
          ? "Saving creates version " +
            (recipe.version_no + 1) +
            ". Earlier versions stay available."
          : "Only a title and category are required."}
      </p>
      <fieldset disabled={busy}>
        <section>
          <div className="columns">
            <Field
              name="Title"
              value={form.title}
              set={(title) => update({ title })}
              required
            />
            <label>
              Category
              <select
                required
                value={form.category_id}
                onChange={(e) =>
                  update({ category_id: Number(e.target.value) })
                }
              >
                {categories.map((c) => (
                  <option value={c.id} key={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Field
            name="Description"
            value={form.description}
            set={(description) => update({ description })}
            multi
          />
          <Field
            name="Tags"
            value={tags}
            set={setTags}
            hint="Separate with commas"
          />
          <div className="thirds">
            <Field
              name="Yield amount"
              numeric
              value={form.yield_amount}
              set={(yield_amount) =>
                update({ yield_amount: yield_amount || null })
              }
            />
            <Field
              name="Yield unit"
              value={form.yield_unit}
              set={(yield_unit) => update({ yield_unit })}
            />
            <Field
              name="Yield text"
              value={form.yield_text}
              set={(yield_text) => update({ yield_text })}
            />
          </div>
        </section>
        <section>
          <h2>Ingredients</h2>
          {ingredients.map((item, i) => (
            <div className="entry" key={i}>
              <RowButtons
                index={i}
                last={i === ingredients.length - 1}
                kind="ingredient"
                move={(delta) =>
                  update({ ingredients: reorder(ingredients, i, delta) })
                }
              />
              <Field
                name="Name"
                value={item.name}
                set={(name) => changeIngredient(i, { name })}
                required
              />
              <div className="thirds">
                <Field
                  name="Amount"
                  numeric
                  value={item.amount}
                  set={(amount) =>
                    changeIngredient(i, { amount: amount || null })
                  }
                />
                <Field
                  name="Unit"
                  value={item.unit}
                  set={(unit) => changeIngredient(i, { unit })}
                />
                <Field
                  name="Amount text"
                  hint="To taste"
                  value={item.amount_text}
                  set={(amount_text) => changeIngredient(i, { amount_text })}
                />
              </div>
              <div className="columns">
                <Field
                  name="Preparation"
                  value={item.prep}
                  set={(prep) => changeIngredient(i, { prep })}
                />
                <Field
                  name="Note"
                  value={item.note}
                  set={(note) => changeIngredient(i, { note })}
                />
              </div>
              <label className="check">
                <input
                  type="checkbox"
                  checked={!!item.safety_critical}
                  onChange={(e) =>
                    changeIngredient(i, { safety_critical: e.target.checked })
                  }
                />
                Safety critical
              </label>
            </div>
          ))}
          <button
            className="secondary"
            type="button"
            onClick={() =>
              update({ ingredients: [...ingredients, { name: "" }] })
            }
          >
            <Plus />
            Add ingredient
          </button>
        </section>
        <section>
          <h2>Steps</h2>
          {steps.map((s, i) => (
            <div className="entry" key={i}>
              <RowButtons
                index={i}
                last={i === steps.length - 1}
                kind="step"
                move={(delta) => update({ steps: reorder(steps, i, delta) })}
              />
              <Field
                name="Instruction"
                value={s.instruction}
                multi
                required
                set={(instruction) => changeStep(i, { instruction })}
              />
              <div className="columns">
                <div className="pair">
                  <Field
                    name="Duration"
                    numeric
                    value={s.duration}
                    set={(duration) =>
                      changeStep(i, { duration: duration || null })
                    }
                  />
                  <label>
                    Time unit
                    <select
                      value={s.duration_unit || "min"}
                      onChange={(e) =>
                        changeStep(i, { duration_unit: e.target.value })
                      }
                    >
                      {s.duration_unit &&
                        !durations.includes(s.duration_unit) && (
                          <option>{s.duration_unit}</option>
                        )}
                      {durations.map((u) => (
                        <option key={u}>{u}</option>
                      ))}
                    </select>
                  </label>
                </div>
                <div className="pair">
                  <Field
                    name="Temperature"
                    numeric
                    value={s.temperature}
                    set={(temperature) =>
                      changeStep(i, { temperature: temperature || null })
                    }
                  />
                  <label>
                    Temp unit
                    <select
                      value={s.temperature_unit || "F"}
                      onChange={(e) =>
                        changeStep(i, { temperature_unit: e.target.value })
                      }
                    >
                      {s.temperature_unit &&
                        !["C", "F"].includes(s.temperature_unit) && (
                          <option>{s.temperature_unit}</option>
                        )}
                      <option value="F">°F</option>
                      <option value="C">°C</option>
                    </select>
                  </label>
                </div>
              </div>
            </div>
          ))}
          <button
            type="button"
            className="secondary"
            onClick={() => update({ steps: [...steps, { instruction: "" }] })}
          >
            <Plus />
            Add step
          </button>
        </section>
        <section>
          <h2>Details</h2>
          <Field
            name="Equipment"
            value={form.equipment}
            set={(equipment) => update({ equipment })}
          />
          <Field
            name="Source"
            value={form.source}
            set={(source) => update({ source })}
          />
          <Field
            name="Notes"
            value={form.notes}
            set={(notes) => update({ notes })}
            multi
          />
        </section>
        {error && <p role="alert">{error}</p>}
        <div className="actions">
          <button
            type="button"
            onClick={() => {
              if (!dirty || confirm("Discard your unsaved recipe changes?"))
                cancel();
            }}
          >
            Cancel
          </button>
          <button className="primary">
            <Save />
            {busy ? "Saving…" : recipe ? "Save revision" : "Save recipe"}
          </button>
        </div>
      </fieldset>
    </form>
  );
}
