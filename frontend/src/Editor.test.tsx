// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Editor, reorder } from "./Editor";
import { toDraft } from "./api";

const draft = { title: "Test", category_id: 1 };
const props = {
  categories: [{ id: 1, name: "Test category", sort_order: 1 }],
  cancel: vi.fn(),
  saved: vi.fn(),
};
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("moves and removes rows without mutating the original order", () => {
  const original = ["a", "b", "c"];
  expect(reorder(original, 0, 1)).toEqual(["b", "a", "c"]);
  expect(reorder(original, 1, 0)).toEqual(["a", "c"]);
  expect(original).toEqual(["a", "b", "c"]);
});

it("strips server fields from a version before duplication", () => {
  expect(
    toDraft({
      ...draft,
      id: 3,
      recipe_id: 1,
      version_no: 1,
      created_at: "2026-01-01T00:00:00Z",
    }),
  ).toEqual(draft);
});

it("preserves free-form amounts and pairs units only with specified values", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ id: 3 }, { status: 201 }));
  vi.stubGlobal("fetch", fetch);
  render(<Editor {...props} draft={draft} />);
  fireEvent.click(screen.getByText("Add ingredient"));
  fireEvent.change(screen.getByLabelText("Name"), {
    target: { value: "Salt" },
  });
  fireEvent.change(screen.getByLabelText("Amount text"), {
    target: { value: "to taste" },
  });
  fireEvent.click(screen.getByText("Add step"));
  fireEvent.change(screen.getByLabelText("Instruction"), {
    target: { value: "Mix" },
  });
  fireEvent.change(screen.getByLabelText("Duration"), {
    target: { value: "2" },
  });
  fireEvent.click(screen.getByText("Save recipe"));
  await waitFor(() => expect(props.saved).toHaveBeenCalledWith(3));
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    ingredients: [{ name: "Salt", amount_text: "to taste" }],
    steps: [
      {
        instruction: "Mix",
        duration: "2",
        duration_unit: "min",
        temperature_unit: null,
      },
    ],
  });
});

it("displays unit aliases and retains inputs when the base version conflicts", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ error: { message: "Conflict" } }, { status: 409 }),
    );
  vi.stubGlobal("fetch", fetch);
  const step = {
    instruction: "Mix",
    duration: "30",
    duration_unit: "seconds",
    temperature: "0",
    temperature_unit: "°C",
  };
  render(
    <Editor
      {...props}
      draft={{ ...draft, steps: [step] }}
      recipe={{
        ...draft,
        id: 9,
        version_no: 2,
        version_id: 5,
        created_at: "2026-01-01T00:00:00Z",
        favorite: false,
      }}
    />,
  );
  expect(screen.getByDisplayValue("seconds")).toBeTruthy();
  expect((screen.getByLabelText("Temp unit") as HTMLSelectElement).value).toBe(
    "°C",
  );
  fireEvent.change(screen.getByLabelText("Title"), {
    target: { value: "Unsaved title" },
  });
  fireEvent.click(screen.getByText("Save revision"));
  expect((await screen.findByRole("alert")).textContent).toBe("Conflict");
  expect(fetch.mock.calls[0][0]).toBe("/api/v1/recipes/9/versions");
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toMatchObject({
    base_version_no: 2,
    steps: [step],
  });
  expect(screen.getByDisplayValue("Unsaved title")).toBeTruthy();
  expect(props.saved).not.toHaveBeenCalled();
});
