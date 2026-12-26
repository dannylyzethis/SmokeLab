import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CookingPot } from "lucide-react";
import { request, useResource, type Schema, type Draft } from "./api";
import { Session } from "./Session";
import "./cooking.css";

type Method = "POST" | "PATCH";
type Pending = { path: string; body: object; method: Method };
const key = "smokelab:pending";
function recover(): Pending | null {
  try {
    const stored = sessionStorage.getItem(key);
    return stored ? JSON.parse(stored) : null;
  } catch {
    return null;
  }
}

// Keep an unacknowledged write in this tab until the server confirms it.
// Never invent a fresh ID when a response is lost.
export function useCooking(saved: (id: number) => void) {
  const [pending, setPending] = useState(recover);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmed, confirmSave] = useState(false);
  useEffect(() => {
    if (!confirmed) return;
    const timer = setTimeout(() => confirmSave(false), 3000);
    return () => clearTimeout(timer);
  }, [confirmed]);
  const lock = useRef(false);
  async function submit(write: Pending) {
    if (lock.current) return;
    lock.current = true;
    confirmSave(false);
    setBusy(true);
    setError("");
    setPending(write);
    try {
      sessionStorage.setItem(key, JSON.stringify(write));
      const batch = await request<Schema["Batch"]>(
        write.path,
        write.body,
        write.method,
      );
      sessionStorage.removeItem(key);
      if (write.path === "batches" && !("version_id" in write.body))
        sessionStorage.removeItem("smokelab:label");
      sessionStorage.removeItem("smokelab:form:" + batch.id);
      setPending(null);
      confirmSave(true);
      saved(batch.id);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function send(path: string, body: object, method: Method = "POST") {
    if (!pending)
      void submit({
        path,
        body: { ...body, request_id: crypto.randomUUID() },
        method,
      });
  }
  const notice = confirmed ? (
    <div className="save-receipt" role="status">
      Session saved
    </div>
  ) : (
    pending && (
      <div className="write-state" role={busy ? "status" : "alert"}>
        {busy ? (
          "Saving…"
        ) : (
          <>
            <strong>Unsaved entry</strong>{" "}
            {error || "Check whether the last entry was saved."}
            <details>
              <summary>Entry details</summary>
              <pre>{JSON.stringify(pending.body, null, 2)}</pre>
            </details>
            <div className="actions">
              <button className="primary" onClick={() => submit(pending)}>
                Retry
              </button>
              <button
                onClick={() => {
                  if (
                    confirm(
                      "Stop retrying? A lost response may mean this entry was already saved. Check the timeline before submitting again.",
                    )
                  ) {
                    try {
                      sessionStorage.removeItem(key);
                    } catch {
                      setError("Browser storage unavailable");
                    }
                    setPending(null);
                  }
                }}
              >
                Stop retrying
              </button>
            </div>
          </>
        )}
      </div>
    )
  );
  return { send, notice, pending: !!pending };
}
type Cooking = ReturnType<typeof useCooking>;
export function Sessions({ send, pending }: Cooking) {
  const [label, setLabel] = useState(() => {
    try {
      return sessionStorage.getItem("smokelab:label") || "";
    } catch {
      return "";
    }
  });
  const [storageError, setStorageError] = useState(false);
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const list = useResource(
    "batches?page=" + page + (status ? "&status=" + status : ""),
    request<Schema["BatchPage"]>,
  );
  const data = list.data;
  return (
    <>
      <h1>Cooking sessions</h1>
      {storageError && (
        <p role="alert">
          Browser storage unavailable. Enable storage for session recovery
          before saving.
        </p>
      )}
      <p>
        Start here for an improvised meal, or choose a recipe version from the
        library.
      </p>
      <form
        className="start-session"
        onSubmit={(e) => {
          e.preventDefault();
          if (label.trim()) send("batches", { label: label.trim() });
        }}
      >
        <label>
          Session name
          <input
            required
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              try {
                sessionStorage.setItem("smokelab:label", e.target.value);
              } catch {
                setStorageError(true);
              }
            }}
          />
        </label>
        <button className="primary" disabled={pending || !label.trim()}>
          <CookingPot />
          Start session
        </button>
      </form>
      <div className="heading">
        <h2>Recent sessions</h2>
        <select
          aria-label="Filter sessions"
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
        >
          <option value="">All sessions</option>
          <option value="active">Active</option>
          <option value="completed">Completed</option>
          <option value="archived">Archived</option>
        </select>
      </div>
      {list.error ? (
        <p role="alert">
          {list.error}
          <button onClick={list.retry}>Retry loading</button>
        </p>
      ) : !data ? (
        <p>Loading…</p>
      ) : !data.items.length ? (
        <p>No sessions here yet.</p>
      ) : (
        <>
          <div className="cards">
            {data.items.map((b) => (
              <a key={b.id} className="recipe" href={"#session/" + b.id}>
                <span className="kicker">{b.status}</span>
                <h2>{b.label}</h2>
                <span className="meta">
                  {new Date(b.started_at).toLocaleString()}
                  {b.rating && " · " + b.rating + "/10"}
                </span>
              </a>
            ))}
          </div>
          {data.total > data.page_size && (
            <nav>
              <button disabled={page === 1} onClick={() => setPage(page - 1)}>
                Previous
              </button>
              {page}
              <button
                disabled={page * data.page_size >= data.total}
                onClick={() => setPage(page + 1)}
              >
                Next
              </button>
            </nav>
          )}
        </>
      )}
    </>
  );
}
export function Run({
  id,
  send,
  pending,
  review,
}: { id: string; review: (draft: Draft) => void } & Cooking) {
  const path = "batches/" + id;
  const result = useResource(path, request<Schema["Batch"]>);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  async function promote() {
    setLoading(true);
    try {
      review(await request<Draft>(path + "/recipe-draft", {}));
    } catch (e) {
      setError((e as Error).message);
      setLoading(false);
    }
  }
  return (
    <>
      <button className="plain" onClick={() => (location.hash = "sessions")}>
        <ArrowLeft />
        All sessions
      </button>
      {error && <p role="alert">{error}</p>}
      {result.error ? (
        <p role="alert">
          {result.error}
          <button onClick={result.retry}>Retry loading</button>
        </p>
      ) : result.data ? (
        <Session
          batch={result.data}
          send={(suffix, body, method) => send(path + suffix, body, method)}
          pending={pending || loading}
          promote={promote}
        />
      ) : (
        <p>Loading…</p>
      )}
    </>
  );
}
