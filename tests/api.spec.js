import { expect, test } from './fixture.js';

const soup = {
  title: 'Ciorbă de legume', category_id: 1, tags: ['Weeknight'],
  description: 'Sample broth', yield_amount: '2', yield_unit: 'bowls',
  source: 'QA fixture', notes: 'Test only', equipment: 'Pot',
  ingredients: [
    { name: 'Onion', amount: '1.25', unit: 'cup', prep: 'diced', note: 'small' },
    { name: 'Black pepper', amount_text: 'to taste' },
  ],
  steps: [
    { instruction: 'Stir', duration: '1', duration_unit: 'min' },
    { instruction: 'Rest', temperature: '70', temperature_unit: 'F' },
  ],
};

test('A1 migrates an empty file, restarts and preserves ordered data', async ({ app }) => {
  const { call } = app;
  expect(await call('/recipes')).toEqual({ items: [], total: 0, page: 1, page_size: 20 });
  const categories = await call('/categories');
  expect(categories.items[0]).toMatchObject({ id: 1, name: 'Soups/Broths' });
  const recipe = await call('/recipes', 'POST', soup);
  const path = '/recipes/' + recipe.id;
  const detail = path + '/versions/' + recipe.version_id;
  const first = await call(detail);
  expect(first).toMatchObject({ ...soup, recipe_id: recipe.id, version_no: 1 });
  await app.restart();
  expect(await call('/categories')).toEqual(categories);
  expect(await call(path)).toEqual(recipe);
  expect(await call(detail)).toEqual(first);
  app.inspect(db => {
    expect(db.prepare('PRAGMA integrity_check').get().integrity_check).toBe('ok');
    expect(db.prepare('PRAGMA journal_mode').get().journal_mode).toBe('wal');
  });
});

test('A2 saves a renamed and reclassified revision with independent history', async ({ app: { call } }) => {
  const recipe = await call('/recipes', 'POST', soup);
  const category = await call('/categories', 'POST', { name: 'Test category' });
  const path = '/recipes/' + recipe.id;
  const versions = path + '/versions';
  const old = await call(versions + '/' + recipe.version_id);
  const draft = {
    ...soup, category_id: category.id, title: 'Second draft', tags: ['Lunch'],
    steps: [...soup.steps].reverse(), ingredients: [...soup.ingredients].reverse(),
  };
  const next = await call(versions, 'POST', { ...draft, base_version_no: 1 });
  expect(next).toMatchObject({ ...draft, version_no: 2 });
  expect(await call(versions + '/' + next.id)).toEqual(next);
  expect(await call(versions + '/' + old.id)).toEqual(old);
  expect(await call(versions)).toMatchObject({ total: 2, items: [next, old] });
  expect(await call(path)).toMatchObject({ title: draft.title, category_id: category.id, version_id: next.id });
  expect((await call('/recipes?q=Weeknight')).items).toEqual([]);
});

test('A3 Unicode, literal search, paging and filters use current records', async ({ app: { call } }) => {
  const first = await call('/recipes', 'POST', soup);
  await call('/recipes', 'POST', { title: 'Other', category_id: 2 });
  for (const term of ['CIORBĂ', 'pEpPeR', 'weeknight', 'BROTH']) {
    expect((await call('/recipes?q=' + encodeURIComponent(term))).items).toEqual([first]);
  }
  expect(await call('/recipes?page_size=1&page=2')).toEqual({
    items: [first], total: 2, page: 2, page_size: 1,
  });
  for (const query of ['q=pepper&category_id=2', 'q=%25', 'q=_', 'favorite=true']) {
    expect((await call('/recipes?' + query)).total).toBe(0);
  }
  const favorite = await call('/recipes/' + first.id, 'PATCH', { favorite: true });
  expect((await call('/recipes?category_id=1&favorite=true')).items).toEqual([favorite]);
});

test('A4 rejects bad IDs, invalid quantities, blank fields and foreign origins atomically', async ({ app, request }) => {
  const { call } = app;
  await call('/recipes/999999', 'GET', undefined, 404);
  await call('/recipes/-1', 'GET', undefined, 422);
  await call('/recipes?page_size=101', 'GET', undefined, 422);
  for (const invalid of [
    { title: ' ' }, { category_id: 0 }, { ingredients: [{ name: ' ' }] },
    { steps: [{ instruction: ' ' }] }, { rating: 11 },
    { steps: [{ instruction: 'Rest', duration: '1', duration_unit: 'F' }] },
    ...['0', '-1', 'NaN', '1/2'].map(amount => ({
      ingredients: [...soup.ingredients, { name: 'Bad amount', amount }],
    })),
  ]) {
    const { error } = await call('/recipes', 'POST', { ...soup, ...invalid }, 422);
    expect(error.message.trim()).toBeTruthy();
  }
  const blocked = await request.post(app.url + '/api/v1/recipes', {
    data: soup, headers: { Origin: 'https://untrusted.invalid' },
  });
  expect(blocked.status()).toBe(403);
  app.inspect(db => {
    for (const table of ['recipes', 'recipe_versions', 'recipe_ingredients', 'recipe_steps', 'ingredients']) {
      expect(db.prepare('SELECT count(*) AS count FROM ' + table).get().count).toBe(0);
    }
  });
});

test('A4 two writers with the same base produce one revision and one conflict', async ({ app: { call } }) => {
  const { id } = await call('/recipes', 'POST', soup);
  const path = '/recipes/' + id + '/versions';
  const replies = await Promise.all(['Left', 'Right'].map(title =>
    call(path, 'POST', { ...soup, title, base_version_no: 1 }, [201, 409])));
  expect(replies.filter(reply => reply.error)).toHaveLength(1);
  const winner = replies.find(reply => !reply.error);
  expect((await call(path)).items).toMatchObject([winner, { version_no: 1, ...soup }]);
});

test('A5 archive retains exact version and batch link, A4 enforces rating bounds', async ({ app }) => {
  const { call, inspect } = app;
  const recipe = await call('/recipes', 'POST', soup);
  const path = '/recipes/' + recipe.id;
  const version = path + '/versions/' + recipe.version_id;
  const before = await call(version);
  inspect(db => {
    const insert = db.prepare('INSERT INTO batches(label,version_id,rating) VALUES (?,?,?)');
    for (const rating of [0, 11]) {
      expect(() => insert.run('Fixture', recipe.version_id, rating)).toThrow(/CHECK/);
    }
    insert.run('Fixture', recipe.version_id, 10);
  });
  const archived = await call(path, 'PATCH', { archived: true });
  expect(archived.archived_at).toBeTruthy();
  expect((await call('/recipes')).total).toBe(0);
  expect((await call('/recipes?archived=true')).items).toEqual([archived]);
  expect(await call(version)).toEqual(before);
  inspect(db => expect(db.prepare('SELECT version_id FROM batches').get().version_id).toBe(before.id));
  await call(path, 'PATCH', { archived: false });
  expect((await call('/recipes')).items).toEqual([recipe]);
});
