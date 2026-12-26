import { randomUUID } from 'node:crypto';
import { expect, test } from './fixture.js';

const action = fields => ({ request_id: randomUUID(), ...fields });

test('A6 ad hoc actuals, phase, correction and timestamps survive restart', async ({ app }) => {
  const { call } = app;
  const batch = await call('/batches', 'POST', action({ label: 'Soup from scratch' }));
  expect(batch.status).toBe('active');
  expect(batch.version_id ?? null).toBeNull();
  const path = '/batches/' + batch.id;
  const ingredients = [
    { name: 'Water', amount: '3', unit: 'cup' },
    { name: 'Ribs', amount_text: 'one rack' },
    { name: 'Onion', note: 'sliced' },
  ];
  for (const ingredient of ingredients) {
    await call(path + '/ingredients', 'POST', action(ingredient));
  }
  const target_at = '2030-01-02T03:04:05Z';
  const pending = await call(path + '/phases', 'POST', action({ name: 'Simmer', target_at }));
  const phase = pending.phases[0];
  expect(phase.state).toBe('pending');
  const phasePath = path + '/phases/' + phase.id;
  await call(phasePath, 'PATCH', action({ state: 'active' }));
  const note = { event_type: 'note', text: 'First sample', occurred_at: '2026-01-01T01:02:03Z' };
  const log = await call(path + '/events', 'POST', action(note));
  const correction = {
    event_type: 'correction', text: 'Second sample', supersedes_event_id: log.events[0].id,
  };
  const measurement = {
    event_type: 'measurement', text: 'Pot', value: '165.5', unit: 'F', phase_id: phase.id,
  };
  await call(path + '/events', 'POST', action(correction));
  await call(path + '/events', 'POST', action(measurement));
  const saved = await call(phasePath, 'PATCH', action({ state: 'completed' }));
  expect(saved.ingredients).toMatchObject(ingredients);
  expect(saved.events).toMatchObject([{ text: note.text }, correction, measurement]);
  expect(Date.parse(saved.events[0].occurred_at)).toBe(Date.parse(note.occurred_at));
  expect(saved.phases[0].state).toBe('completed');
  expect(Date.parse(saved.phases[0].target_at)).toBe(Date.parse(target_at));
  for (const entry of [...saved.ingredients, ...saved.events]) {
    expect(Date.parse(entry.recorded_at)).toBeGreaterThanOrEqual(Date.parse(saved.started_at));
  }
  await app.restart();
  expect(await call(path)).toEqual(saved);
  expect((await call('/batches?status=active')).items).toMatchObject([{ id: batch.id }]);
});

test('A7 old version remains intact and the draft excludes unused planned entries', async ({ app }) => {
  const { call } = app;
  const recipe = await call('/recipes', 'POST', {
    title: 'Original', category_id: 1,
    ingredients: [{ name: 'Onion', amount: '1' }, { name: 'Carrot' }],
    steps: [{ instruction: 'Planned only' }],
  });
  const versions = '/recipes/' + recipe.id + '/versions';
  const source = versions + '/' + recipe.version_id;
  const original = await call(source);
  await call(versions, 'POST', { title: 'Revised', category_id: 2, base_version_no: 1 });
  const batch = await call('/batches', 'POST', action({ label: 'First version', version_id: original.id }));
  expect(batch).toMatchObject({ recipe_id: recipe.id, version_id: original.id, ingredients: [] });
  const path = '/batches/' + batch.id;
  const onion = { name: 'Onion', amount: '2' };
  const garlic = { name: 'Garlic', amount_text: 'to taste' };
  await call(path + '/ingredients', 'POST', action(onion));
  await call(path + '/ingredients', 'POST', action(garlic));
  await call(path + '/events', 'POST', action({ event_type: 'action', text: 'Chop' }));
  const draft = await call(path + '/recipe-draft', 'POST', undefined, 200);
  expect(draft.ingredients).toMatchObject([onion, garlic]);
  expect(draft.steps).toMatchObject([{ instruction: 'Chop' }]);
  expect(await call(source)).toEqual(original);
  expect((await call('/recipes')).total).toBe(1);
});

test('A9 complete once, replay exactly after restart, reject changed payload and invalid ratings', async ({ app }) => {
  const { call } = app;
  const start = action({ label: 'Test batch' });
  const batch = await call('/batches', 'POST', start);
  expect(await call('/batches', 'POST', start)).toEqual(batch);
  const path = '/batches/' + batch.id;
  const note = action({ event_type: 'note', text: 'Test entry' });
  const write = () => call(path + '/events', 'POST', note);
  const [first, second] = await Promise.all([write(), write()]);
  expect(first).toEqual(second);
  await call(path + '/events', 'POST', { ...note, text: 'Mismatch' }, 409);
  for (const rating of [0, 11]) await call(path, 'PATCH', action({ rating }), 422);
  const fields = { status: 'completed', rating: 7, summary: 'Sample', improvements: 'More herbs' };
  const finish = action(fields);
  const completed = await call(path, 'PATCH', finish);
  expect(completed).toMatchObject(fields);
  expect(completed.ended_at).toBeTruthy();
  expect(completed.events).toHaveLength(1);
  await app.restart();
  expect(await write()).toEqual(first);
  expect(await call(path, 'PATCH', finish)).toEqual(completed);
  expect(await call(path)).toEqual(completed);
  await call(path, 'PATCH', action({ status: 'archived' }));
  expect((await call('/batches?status=archived')).items).toMatchObject([{ id: batch.id }]);
});

async function openSession(page, app) {
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const field = name => page.getByLabel(name, { exact: true });
  await page.goto(app.url);
  await click('Cooking sessions');
  await field('Session name').fill('Test soup');
  await click('Start session');
  await expect(page.getByRole('button', { name: 'Add note', exact: true })).toBeVisible();
  return { click, field };
}

test.describe('Mobile cooking', () => {
  test.use({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true });

  test('A8 review and correct an ad hoc draft before saving it', async ({ app, page }) => {
    const { click, field } = await openSession(page, app);
    await click('Add ingredient');
    await field('Name').fill('Onion');
    await click('Save ingredient');
    await expect(page.getByText(/Onion/).first()).toBeVisible();
    await click('Add step');
    await field('Instruction').fill('Slice thinly');
    await click('Save step');
    await expect(page.getByText(/Slice thinly/).first()).toBeVisible();
    await click('Review as recipe');
    await expect(field('Name')).toHaveValue('Onion');
    await expect(field('Amount')).toHaveValue('');
    await expect(page.getByRole('textbox', { name: 'Instruction', exact: true })).toHaveValue('Slice thinly');
    expect((await app.call('/recipes')).total).toBe(0);
    await field('Name').fill('Red onion');
    await field('Title').fill('Reviewed soup');
    await click('Save recipe');
    await expect(page.getByRole('heading', { name: 'Reviewed soup' })).toBeVisible();
    const { items } = await app.call('/recipes');
    expect(items).toHaveLength(1);
    const version = await app.call('/recipes/' + items[0].id + '/versions/' + items[0].version_id);
    expect(version.ingredients).toMatchObject([{ name: 'Red onion' }]);
    const { id } = (await app.call('/batches')).items[0];
    expect((await app.call('/batches/' + id)).ingredients).toMatchObject([{ name: 'Onion' }]);
  });

  test('A11 lost response after commit retains text and retry key across reload', async ({ app, page }) => {
    const { click, field } = await openSession(page, app);
    const path = '/batches/' + (await app.call('/batches')).items[0].id;
    const endpoint = app.url + '/api/v1' + path + '/events';
    const note = 'Forgot the lid for ten minutes';
    let sent;
    await page.route(endpoint, async route => {
      sent = route.request().postDataJSON();
      // Deliver the write but drop its response. The client cannot know if it committed.
      await route.fetch();
      await route.abort('failed');
    }, { times: 1 });
    await click('Add note');
    await field('Note').fill(note);
    await click('Save note');
    const retry = page.getByRole('button', { name: 'Retry', exact: true });
    await expect(retry).toBeVisible();
    await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(note);
    expect((await app.call(path)).events).toMatchObject([{ text: note }]);
    await page.reload();
    await expect(page.getByRole('textbox', { name: 'Note', exact: true })).toHaveValue(note);
    const replay = page.waitForResponse(endpoint);
    await retry.click();
    const response = await replay;
    expect(response.ok()).toBe(true);
    expect(response.request().postDataJSON()).toEqual(sent);
    await expect(retry).toHaveCount(0);
    expect((await app.call(path)).events).toMatchObject([{ text: note }]);
  });
});

test('A7 and A9 desktop cook an older version, adjust a planned amount and finish', async ({ app, page }) => {
  const original = await app.call('/recipes', 'POST', {
    title: 'Test broth', category_id: 1, ingredients: [{ name: 'Water', amount: '2', unit: 'cup', safety_critical: true }],
  });
  const versions = '/recipes/' + original.id + '/versions';
  await app.call(versions, 'POST', { title: 'New broth', category_id: 1, base_version_no: 1 });
  const click = name => page.getByRole('button', { name, exact: true }).click();
  const field = name => page.getByLabel(name, { exact: true });
  await page.goto(app.url);
  await page.getByRole('link', { name: /New broth/ }).click();
  await field('Version').selectOption(String(original.version_id));
  await expect(page.getByRole('heading', { name: 'Test broth' })).toBeVisible();
  await click('Start cooking');
  await click('Log Water');
  await expect(field('Name')).toHaveValue('Water');
  await field('Amount').fill('3');
  await field('Unit').fill('cup');
  await click('Save ingredient');
  await expect(field('Amount')).toHaveCount(0);
  await click('Finish');
  await field('Rating').fill('8');
  await field('Summary').fill('More water than planned');
  await click('Finish batch');
  await expect(field('Summary')).toHaveCount(0);
  const completed = await app.call('/batches?status=completed');
  expect(completed.items).toMatchObject([{
    version_id: original.version_id, status: 'completed', summary: 'More water than planned', rating: 8,
  }]);
  const saved = await app.call('/batches/' + completed.items[0].id);
  expect(saved.ingredients).toMatchObject([{ name: 'Water', amount: '3', unit: 'cup' }]);
  expect(saved.ingredients[0].planned_ingredient_id).toBe(saved.planned_ingredient_ids[0]);
  const draft = await app.call('/batches/' + saved.id + '/recipe-draft', 'POST', undefined, 200);
  expect(draft.ingredients[0].safety_critical).toBe(true);
  expect((await app.call(versions + '/' + original.version_id)).ingredients[0].amount).toBe('2');
});
