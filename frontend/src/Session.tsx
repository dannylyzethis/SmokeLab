import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  Check,
  CookingPot,
  Flame,
  ListOrdered,
  NotebookPen,
  Plus,
  Thermometer,
} from "lucide-react";
import { request, useResource, type Schema, type Version } from "./api";
import "./session.css";

type Batch = Schema["Batch"];
type SessionProps = {
  batch: Batch;
  send: (suffix: string, body: object, method?: "POST" | "PATCH") => void;
  pending: boolean;
  promote: () => void;
};
type Kind =
  Schema["Event"]["event_type"] | "ingredient" | "phase" | "finish" | "review";
type Values = Record<string, string>;
type Entry = { kind: Kind; values: Values; id?: number };

const outcomes = [
  "summary",
  "taste",
  "texture",
  "changes",
  "improvements",
] as const;
const labels: Record<Kind, string> = {
  ingredient: "ingredient",
  note: "note",
  action: "step",
  measurement: "measurement",
  equipment: "equipment",
  correction: "correction",
  phase: "phase",
  finish: "batch",
  review: "review",
};
const quick = [
  ["ingredient", "Add ingredient", Plus],
  ["note", "Add note", NotebookPen],
  ["action", "Add step", ListOrdered],
  ["measurement", "Record measurement", Thermometer],
  ["equipment", "Add equipment", CookingPot],
  ["phase", "Add phase", Flame],
] as const;

const stamp = (utc: string) => new Date(utc).toLocaleString();
function localTime(utc?: string | null) {
  if (!utc) return "";
  const date = new Date(utc);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}
function amount(i: Schema["Actual"] | Schema["Ingredient"]) {
  return [i.amount, i.unit, i.amount_text].filter(Boolean).join(" ");
}

function submitEntry(
  { kind, values: v, id }: Entry,
  send: SessionProps["send"],
) {
  switch (kind) {
    case "ingredient":
      return send("/ingredients", {
        planned_ingredient_id: id ?? null,
        name: v.name,
        amount: v.amount || null,
        amount_text: v.amount_text || null,
        unit: v.unit || null,
        note: v.note || null,
      });
    case "phase": {
      const phase = {
        target_at: v.target_at ? new Date(v.target_at).toISOString() : null,
        notes: v.notes || null,
      };
      return id
        ? send("/phases/" + id, phase, "PATCH")
        : send("/phases", { name: v.name, ...phase });
    }
    case "finish":
    case "review":
      return send(
        "",
        {
          ...(kind === "finish" ? { status: "completed" } : {}),
          rating: v.rating ? Number(v.rating) : null,
          ...Object.fromEntries(outcomes.map((key) => [key, v[key] ?? null])),
        },
        "PATCH",
      );
    default:
      return send("/events", {
        event_type: kind,
        text: v.text,
        value: v.value || null,
        unit: v.unit || null,
        occurred_at: v.occurred_at
          ? new Date(v.occurred_at).toISOString()
          : null,
        supersedes_event_id: id ?? null,
        phase_id: v.phase_id ? Number(v.phase_id) : null,
      });
  }
}

function EntryForm({
  entry,
  change,
  batch,
  send,
  pending,
}: { entry: Entry; change: (entry?: Entry) => void } & Omit<
  SessionProps,
  "promote"
>) {
  const { kind, values, id } = entry;
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    form.current?.querySelector<HTMLElement>("input,textarea")?.focus();
  }, []);
  const set = (key: string, value: string) =>
    change({ ...entry, values: { ...values, [key]: value } });
  function field(
    key: string,
    label: string,
    options: {
      required?: boolean;
      large?: boolean;
      decimal?: boolean;
      date?: boolean;
    } = {},
  ) {
    const props = {
      value: values[key] ?? "",
      required: options.required,
      onChange: (
        e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>,
      ) => set(key, e.target.value),
    };
    return (
      <label key={key}>
        {label}
        {options.large ? (
          <textarea {...props} />
        ) : (
          <input
            {...props}
            list={
              key === "unit" && kind === "ingredient"
                ? "recent-ingredient-units"
                : undefined
            }
            type={options.date ? "datetime-local" : "text"}
            inputMode={options.decimal ? "decimal" : undefined}
          />
        )}
      </label>
    );
  }
  function fields() {
    switch (kind) {
      case "ingredient":
        return (
          <>
            {field("name", "Name", { required: true })}
            <div className="pair">
              {field("amount", "Amount", { decimal: true })}
              {field("unit", "Unit")}
            </div>
            <datalist id="recent-ingredient-units">
              {[
                ...new Set(
                  batch.ingredients.map((item) => item.unit).reverse(),
                ),
              ].map((unit) => unit && <option key={unit} value={unit} />)}
            </datalist>
            {field("amount_text", "Amount text")}
            {field("note", "Note")}
          </>
        );
      case "phase":
        return (
          <>
            {!id && field("name", "Phase name", { required: true })}
            {field("target_at", "Target time", { date: true })}
            {field("notes", "Notes", { large: true })}
          </>
        );
      case "finish":
      case "review":
        return (
          <>
            <label>
              Rating
              <input
                type="number"
                min="1"
                max="10"
                step="1"
                placeholder="1–10"
                value={values.rating ?? ""}
                onChange={(e) => set("rating", e.target.value)}
              />
            </label>
            {outcomes.map((key) =>
              field(key, key[0].toUpperCase() + key.slice(1), {
                large: key === "summary",
              }),
            )}
          </>
        );
      default: {
        const measurement = kind === "measurement";
        const label = {
          note: "Note",
          action: "Instruction",
          equipment: "Equipment",
          measurement: "Measurement",
          correction: "Correction",
        }[kind];
        return (
          <>
            {field("text", label, { required: true, large: !measurement })}
            {(measurement || kind === "correction") && (
              <div className="pair">
                {field("value", "Value", {
                  required: measurement || !!values.unit,
                  decimal: true,
                })}
                {field("unit", "Unit", {
                  required: measurement || !!values.value,
                })}
              </div>
            )}
            {field("occurred_at", "Occurred at", { date: true })}
            {!!batch.phases.length && (
              <label>
                Phase
                <select
                  value={values.phase_id || ""}
                  onChange={(e) => set("phase_id", e.target.value)}
                >
                  <option value="">No phase</option>
                  {batch.phases.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        );
      }
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!pending) submitEntry(entry, send);
  }
  return (
    <form className="log-form" ref={form} onSubmit={submit}>
      <fieldset disabled={pending}>
        <legend>
          {kind === "finish"
            ? "Finish batch"
            : kind === "review"
              ? "Edit review"
              : kind === "correction"
                ? "Correct entry"
                : id
                  ? "Edit phase"
                  : "New " + labels[kind]}
        </legend>
        {fields()}
        <div className="actions">
          <button type="button" onClick={() => change()}>
            Discard
          </button>
          <button className="primary">
            {kind === "finish" ? "Finish batch" : "Save " + labels[kind]}
          </button>
        </div>
      </fieldset>
    </form>
  );
}

type Open = (kind: Kind, values?: Values, id?: number) => void;
function Plan({ batch, open }: { batch: Batch; open?: Open }) {
  const { data, error, retry } = useResource(
    "recipes/" + batch.recipe_id + "/versions/" + batch.version_id,
    request<Version>,
  );
  if (error)
    return (
      <div role="alert">
        {error} <button onClick={retry}>Retry plan</button>
      </div>
    );
  if (!data) return <p>Loading recipe…</p>;
  return (
    <section>
      <h2>
        {data.title} · Version {data.version_no}
      </h2>
      <div className="columns">
        <div>
          <h3>Planned ingredients</h3>
          {data.ingredients?.map((i, index) => (
            <div className="log-line" key={index}>
              <span>
                {i.name} {amount(i)} {i.prep} {i.note}
                {i.safety_critical && <strong> · Safety critical</strong>}
              </span>
              {open && (
                <button
                  onClick={() =>
                    open(
                      "ingredient",
                      { name: i.name },
                      batch.planned_ingredient_ids[index],
                    )
                  }
                >
                  Log {i.name}
                </button>
              )}
            </div>
          ))}
          {!data.ingredients?.length && <p>None planned</p>}
        </div>
        <div>
          <h3>Recorded ingredients</h3>
          {batch.ingredients.map((i) => (
            <div className="log-line" key={i.id}>
              {i.name} {amount(i)} {i.note}
            </div>
          ))}
          {!batch.ingredients.length && <p>None recorded</p>}
        </div>
      </div>
      {!!data.steps?.length && (
        <details>
          <summary>Recipe steps</summary>
          <ol>
            {data.steps.map((s, k) => (
              <li key={k}>
                {s.instruction} {s.duration} {s.duration_unit} {s.temperature}{" "}
                {s.temperature_unit}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}

function Timeline({ batch, open }: { batch: Batch; open?: Open }) {
  const corrected = new Set(batch.events.map((e) => e.supersedes_event_id));
  const entries = [...batch.events, ...batch.ingredients].sort(
    (a, b) => Date.parse(b.recorded_at) - Date.parse(a.recorded_at),
  );
  return (
    <section>
      <h2>Timeline</h2>
      {!entries.length && (
        <p>Record an ingredient, action or note as you cook.</p>
      )}
      {entries.map((item) => {
        const event = "event_type" in item ? item : null;
        const phase = batch.phases.find((p) => p.id === event?.phase_id);
        const previous = event && corrected.has(event.id);
        return (
          <div className="log-line" key={(event ? "e" : "i") + item.id}>
            <div>
              <small>
                {event
                  ? labels[event.event_type] + " #" + event.id
                  : "ingredient"}{" "}
                · {stamp(item.recorded_at)}
                {event?.supersedes_event_id &&
                  " · replaces #" + event.supersedes_event_id}
                {phase && " · " + phase.name}
                {previous && " · corrected"}
              </small>
              <p className={previous ? "superseded" : ""}>
                {"name" in item
                  ? [item.name, amount(item), item.note]
                      .filter(Boolean)
                      .join(" · ")
                  : [item.text, item.value, item.unit]
                      .filter(Boolean)
                      .join(" ")}
              </p>
              {event?.occurred_at && (
                <small>Occurred {stamp(event.occurred_at)}</small>
              )}
            </div>
            {open && event && !previous && (
              <button
                onClick={() =>
                  open(
                    "correction",
                    {
                      text: event.text,
                      value: event.value ?? "",
                      unit: event.unit ?? "",
                      phase_id: String(event.phase_id ?? ""),
                      occurred_at: localTime(event.occurred_at),
                    },
                    event.id,
                  )
                }
              >
                Correct
              </button>
            )}
          </div>
        );
      })}
    </section>
  );
}

export function Session({ batch, send, pending, promote }: SessionProps) {
  const key = "smokelab:form:" + batch.id;
  const [storageError, setStorageError] = useState(false);
  const [entry, setEntry] = useState<Entry | undefined>(() => {
    try {
      return JSON.parse(sessionStorage.getItem(key) ?? "null") ?? undefined;
    } catch {
      return undefined;
    }
  });
  function change(next?: Entry) {
    setEntry(next);
    try {
      if (next) sessionStorage.setItem(key, JSON.stringify(next));
      else sessionStorage.removeItem(key);
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }
  const active = batch.status === "active";
  const archived = batch.status === "archived";
  const open: Open = (kind, values = {}, id) => {
    if (kind === "measurement") {
      const recent = [...batch.events].reverse().find((event) => event.unit);
      values = { unit: recent?.unit ?? "", ...values };
    }
    change({ kind, values, id });
  };
  const log = active && !pending && !entry ? open : undefined;
  const review = Object.fromEntries(outcomes.map((k) => [k, batch[k] ?? ""]));
  function archive() {
    if (
      archived ||
      window.confirm("Archive this batch? You can restore it later.")
    ) {
      send(
        "",
        {
          status: archived
            ? batch.ended_at
              ? "completed"
              : "active"
            : "archived",
        },
        "PATCH",
      );
    }
  }
  return (
    <div className="session">
      <div>
        <div className="kicker">{batch.status}</div>
        <h1>{batch.label}</h1>
        <small>
          Started {stamp(batch.started_at)}
          {batch.ended_at && " · Finished " + stamp(batch.ended_at)}
        </small>
      </div>
      {storageError && (
        <p role="alert">
          This browser cannot save this draft. Stay on the page until saved.
        </p>
      )}
      {entry ? (
        <EntryForm {...{ entry, change, batch, send, pending }} />
      ) : (
        active && (
          <div className="quick">
            {quick.map(([kind, title, Icon]) => (
              <button
                key={kind}
                disabled={pending}
                className={kind === "ingredient" ? "primary" : ""}
                onClick={() => open(kind)}
              >
                <Icon />
                {title}
              </button>
            ))}
            <button
              className="secondary"
              disabled={pending}
              onClick={() =>
                open("finish", {
                  ...review,
                  rating: String(batch.rating ?? ""),
                })
              }
            >
              <Check />
              Finish
            </button>
          </div>
        )
      )}
      {!!batch.phases.length && (
        <section>
          <h2>Phases</h2>
          {batch.phases.map((p) => (
            <div key={p.id} className="log-line">
              <div>
                <strong>
                  {p.name} · {p.state}
                </strong>
                {p.target_at && <p>Target {stamp(p.target_at)}</p>}
                {p.started_at && <p>Started {stamp(p.started_at)}</p>}
                {p.ended_at && <p>Ended {stamp(p.ended_at)}</p>}
                <p>{p.notes}</p>
              </div>
              {log && p.state !== "completed" && (
                <div className="actions">
                  <button
                    onClick={() =>
                      open(
                        "phase",
                        {
                          target_at: localTime(p.target_at),
                          notes: p.notes ?? "",
                        },
                        p.id,
                      )
                    }
                  >
                    Edit phase
                  </button>
                  <button
                    onClick={() =>
                      send(
                        "/phases/" + p.id,
                        {
                          state: p.state === "pending" ? "active" : "completed",
                        },
                        "PATCH",
                      )
                    }
                  >
                    {p.state === "pending" ? "Start phase" : "Finish phase"}
                  </button>
                </div>
              )}
            </div>
          ))}
        </section>
      )}
      {batch.version_id && batch.recipe_id && <Plan batch={batch} open={log} />}
      <Timeline batch={batch} open={log} />
      {(batch.ended_at ||
        batch.rating ||
        Object.values(review).some(Boolean)) && (
        <section>
          <h2>Review</h2>
          {batch.rating && <p>Rating {batch.rating}/10</p>}
          {outcomes.map(
            (k) =>
              batch[k] && (
                <p key={k}>
                  <strong>{k[0].toUpperCase() + k.slice(1)}</strong> {batch[k]}
                </p>
              ),
          )}
          {!archived && (
            <button
              disabled={pending || !!entry}
              onClick={() =>
                open("review", {
                  ...review,
                  rating: String(batch.rating ?? ""),
                })
              }
            >
              Edit review
            </button>
          )}
        </section>
      )}
      <div className="actions">
        <button
          disabled={pending || !!entry}
          className="secondary"
          onClick={promote}
        >
          Review as recipe
        </button>
        <button disabled={pending || !!entry} onClick={archive}>
          {archived ? "Restore batch" : "Archive batch"}
        </button>
      </div>
    </div>
  );
}
