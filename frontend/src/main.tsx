import { useCooking, Sessions, Run } from "./Cooking";
import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Flame,
  Heart,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  Search,
  Soup,
} from "lucide-react";
import {
  all,
  request,
  toDraft,
  useResource,
  type Category,
  type Recipe,
  type Schema,
  type Version,
} from "./api";
import { Editor, type Editing } from "./Editor";
import "@fontsource-variable/source-sans-3";
import "@fontsource-variable/fraunces";
import "./style.css";
import pot from "./pot.svg";

function Pending({ error, retry }: { error?: string; retry: () => void }) {
  return error ? (
    <div role="alert">
      {error} <button onClick={retry}>Retry</button>
    </div>
  ) : (
    <p role="status">Loading…</p>
  );
}

const defaults = { q: "", category: "", tab: "All recipes", page: 1 };
type Filters = typeof defaults;
function Library({
  categories,
  create,
  filters,
  set,
}: {
  categories: Category[];
  create: () => void;
  filters: Filters;
  set: (f: Filters) => void;
}) {
  const [list, setList] = useState(false);
  const { q, category, tab, page } = filters;
  const change = (updates: Partial<Filters>) =>
    set({ ...filters, page: 1, ...updates });
  const params = new URLSearchParams({ page: String(page), page_size: "12" });
  if (q.trim()) params.set("q", q.trim());
  if (category) params.set("category_id", category);
  if (tab === "Favorites") params.set("favorite", "true");
  if (tab === "Archived") params.set("archived", "true");
  const result = useResource(
    "recipes?" + params,
    request<Schema["RecipePage"]>,
  );
  const data = result.data;
  const filtered = !!(q || category || tab !== defaults.tab || page > 1);
  return (
    <>
      <div className="heading">
        <h1>Recipe library</h1>
        <button className="primary" onClick={create}>
          <Plus />
          New recipe
        </button>
      </div>
      <div className="filters">
        <label className="search">
          <Search />
          <input
            type="search"
            aria-label="Search recipes"
            placeholder="Search recipes, ingredients, or tags"
            value={q}
            onChange={(e) => change({ q: e.target.value })}
          />
        </label>
        <select
          aria-label="Category"
          value={category}
          onChange={(e) => change({ category: e.target.value })}
        >
          <option value="">All categories</option>
          <Options categories={categories} />
        </select>
      </div>
      <div className="tabs">
        {(
          [
            ["All recipes", BookOpen],
            ["Favorites", Heart],
            ["Archived", Archive],
          ] as const
        ).map(([name, Icon]) => (
          <button
            key={name}
            onClick={() => change({ tab: name })}
            aria-pressed={tab === name}
          >
            <Icon />
            {name}
          </button>
        ))}
        <div className="views">
          <button
            aria-label="Grid view"
            aria-pressed={!list}
            onClick={() => setList(false)}
          >
            <LayoutGrid />
          </button>
          <button
            aria-label="List view"
            aria-pressed={list}
            onClick={() => setList(true)}
          >
            <List />
          </button>
        </div>
      </div>
      {!data ? (
        <Pending {...result} />
      ) : !data.items.length ? (
        <section className="empty">
          {filtered ? <Search size={42} /> : <img alt="" src={pot} />}
          <h2>{filtered ? "No matching recipes" : "No recipes yet"}</h2>
          <p>
            {filtered
              ? "Try another search or clear your filters."
              : "Add your first recipe to start your personal cookbook."}
          </p>
          <button
            className="secondary"
            onClick={filtered ? () => set(defaults) : create}
          >
            {filtered ? (
              "Clear filters"
            ) : (
              <>
                <Plus />
                Create first recipe
              </>
            )}
          </button>
        </section>
      ) : (
        <>
          <div className={list ? "rows" : "cards"}>
            {data.items.map((r) => (
              <a key={r.id} href={"#" + r.id} className="recipe">
                <span className="kicker">
                  <Soup />
                  {categories.find((c) => c.id === r.category_id)?.name}
                </span>
                <h2>{r.title}</h2>
                <span className="meta">
                  Version {r.version_no}
                  {r.favorite && (
                    <Heart fill="currentColor" aria-label="Favorite" />
                  )}
                </span>
              </a>
            ))}
          </div>
          {data.total > data.page_size && (
            <nav>
              <button
                disabled={page === 1}
                onClick={() => change({ page: page - 1 })}
              >
                <ChevronLeft />
                Previous
              </button>
              {page} / {Math.ceil(data.total / data.page_size)}
              <button
                disabled={page * data.page_size >= data.total}
                onClick={() => change({ page: page + 1 })}
              >
                Next
                <ChevronRight />
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
function Options({ categories }: { categories: Category[] }) {
  return categories.map(({ id, name }) => (
    <option key={id} value={id}>
      {name}
    </option>
  ));
}

async function loadRecipe(path: string) {
  const recipe = await request<Recipe>(path);
  const current = await request<Version>(
    path + "/versions/" + recipe.version_id,
  );
  const versions =
    recipe.version_no === 1
      ? [current]
      : await all<Version>(path + "/versions");
  return { recipe, current, versions };
}
function Detail({
  id,
  categories,
  edit,
  cooking,
}: {
  cooking: ReturnType<typeof useCooking>;
  id: string;
  categories: Category[];
  edit: (e: Editing) => void;
}) {
  const path = "recipes/" + id;
  const result = useResource(path, loadRecipe);
  const [selection, select] = useState<number>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function patch(body: Schema["Patch"]) {
    setBusy(true);
    setError("");
    try {
      await request(path, body, "PATCH");
      result.retry();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!result.data)
    return (
      <>
        {result.error && (
          <button className="plain" onClick={() => (location.hash = "")}>
            <ArrowLeft />
            Back to library
          </button>
        )}
        <Pending {...result} />
      </>
    );
  const { recipe, current, versions } = result.data;
  const v = versions.find((v) => v.id === selection) ?? current;
  return (
    <>
      <button className="plain" onClick={() => (location.hash = "")}>
        <ArrowLeft />
        Back to library
      </button>
      <article>
        <div className="heading">
          <span className="kicker">
            {categories.find((c) => c.id === v.category_id)?.name}
            {recipe.archived_at && " · Archived"}
          </span>
          <select
            aria-label="Version"
            value={v.id}
            onChange={(e) => select(Number(e.target.value))}
          >
            {versions.map((item) => (
              <option key={item.id} value={item.id}>
                Version {item.version_no} ·{" "}
                {new Date(item.created_at).toLocaleDateString()}
              </option>
            ))}
          </select>
        </div>
        <h1>{v.title}</h1>
        <p>{v.description}</p>
        <div className="actions">
          <button
            disabled={cooking.pending}
            onClick={() =>
              cooking.send("batches", { label: v.title, version_id: v.id })
            }
          >
            Start cooking
          </button>
          {v.id === recipe.version_id && (
            <button
              className="primary"
              onClick={() => edit({ draft: toDraft(v), recipe })}
            >
              <Pencil />
              Edit recipe
            </button>
          )}
          <button
            aria-pressed={recipe.favorite}
            disabled={busy}
            onClick={() => patch({ favorite: !recipe.favorite })}
          >
            <Heart fill={recipe.favorite ? "currentColor" : "none"} />
            Favorite
          </button>
          <button
            onClick={() =>
              edit({ draft: { ...toDraft(v), title: v.title + " (copy)" } })
            }
          >
            <Copy />
            Duplicate
          </button>
          <button
            disabled={busy}
            onClick={() => patch({ archived: !recipe.archived_at })}
          >
            {recipe.archived_at ? (
              <>
                <ArchiveRestore />
                Restore
              </>
            ) : (
              <>
                <Archive />
                Archive
              </>
            )}
          </button>
        </div>
        {error && <p role="alert">{error}</p>}
        <Info name="Tags" value={v.tags?.join(", ")} />
        <Info
          name="Yield"
          value={[v.yield_amount, v.yield_unit, v.yield_text]
            .filter(Boolean)
            .join(" ")}
        />
        <Info name="Equipment" value={v.equipment} />
        <div className="columns">
          <section>
            <h2>Ingredients</h2>
            <ul>
              {v.ingredients?.map((i, index) => (
                <li key={index}>
                  <b>
                    {[i.amount, i.unit, i.amount_text]
                      .filter(Boolean)
                      .join(" ")}
                  </b>{" "}
                  {i.name}
                  {i.prep && ", " + i.prep}
                  {i.note && " — " + i.note}
                  {i.safety_critical && <strong> · Safety critical</strong>}
                </li>
              ))}
            </ul>
            {!v.ingredients?.length && <p>None recorded</p>}
          </section>
          <section>
            <h2>Steps</h2>
            <ol>
              {v.steps?.map((s, index) => (
                <li key={index}>
                  {s.instruction}
                  <strong>
                    {s.duration && " · " + s.duration + " " + s.duration_unit}
                    {s.temperature &&
                      " · " +
                        s.temperature +
                        " °" +
                        s.temperature_unit?.replace("°", "")}
                  </strong>
                </li>
              ))}
            </ol>
            {!v.steps?.length && <p>None recorded</p>}
          </section>
        </div>
        <Info name="Notes" value={v.notes} />
        <Info name="Source" value={v.source} />
      </article>
    </>
  );
}

function Info({ name, value }: { name: string; value?: string | null }) {
  return value ? (
    <p>
      <strong>{name}</strong> {value}
    </p>
  ) : null;
}

function App() {
  const result = useResource("categories", all<Category>);
  const [id, navigate] = useState(location.hash.slice(1));
  const [editing, edit] = useState<Editing>();
  const [filters, set] = useState(defaults);
  const [refresh, reload] = useState(0);
  useEffect(() => {
    function onChange() {
      if (editing && !window.confirm("Discard your unsaved recipe changes?")) {
        history.replaceState(null, "", "#" + id);
        return;
      }
      edit(undefined);
      navigate(location.hash.slice(1));
    }
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, [editing, id]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [editing, id]);
  const cooking = useCooking((batchId) => {
    const next = "session/" + batchId;
    if (id !== next) history.pushState(null, "", "#" + next);
    navigate(next);
    reload((n) => n + 1);
  });
  const sessions = id === "sessions" || /^session\/[0-9]+$/.test(id);
  const categories = result.data;
  return (
    <>
      <header>
        <div>
          <span className="brand">
            <Flame />
            SmokeLab
          </span>
          <span className="status">
            <Database />
            {categories
              ? "Local library"
              : result.error
                ? "Unavailable"
                : "Connecting…"}
          </span>
        </div>
      </header>
      <main>
        {!editing && (
          <div className="mode">
            <button
              aria-pressed={!sessions}
              onClick={() => (location.hash = "")}
            >
              Recipes
            </button>
            <button
              aria-pressed={sessions}
              onClick={() => (location.hash = "sessions")}
            >
              Cooking sessions
            </button>
          </div>
        )}
        {cooking.notice}
        {!categories ? (
          <Pending {...result} />
        ) : editing ? (
          <>
            {sessions && (
              <p role="status">
                Review recorded ingredients and actions. Saving creates a
                separate recipe.
              </p>
            )}
            <Editor
              {...editing}
              categories={categories}
              cancel={() => edit(undefined)}
              saved={(recipeId) => {
                edit(undefined);
                reload(refresh + 1);
                if (id !== String(recipeId))
                  history.pushState(null, "", "#" + recipeId);
                navigate(String(recipeId));
              }}
            />
          </>
        ) : id === "sessions" ? (
          <Sessions {...cooking} />
        ) : sessions ? (
          <Run
            key={id + ":" + refresh}
            id={id.split("/")[1]}
            {...cooking}
            review={(draft) => edit({ draft })}
          />
        ) : id ? (
          <Detail
            cooking={cooking}
            key={id + ":" + refresh}
            id={encodeURIComponent(id)}
            categories={categories}
            edit={edit}
          />
        ) : (
          <Library
            categories={categories}
            filters={filters}
            set={set}
            create={() =>
              edit({ draft: { title: "", category_id: categories[0]?.id } })
            }
          />
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
