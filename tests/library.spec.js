import { expect, test } from './fixture.js';

// Check rendered bounds, including controls that might be clipped by a container.
async function checkLayout(page) {
  await expect.poll(() => page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const problems = [];
    if (document.documentElement.scrollWidth > viewport) problems.push('horizontal scroll');
    for (const el of document.querySelectorAll('button, a[href], input, textarea, select')) {
      const target = el.type === 'checkbox' ? el.labels[0] || el : el;
      const { width, height, left, right } = target.getBoundingClientRect();
      if (!width || !height) continue;
      if (left < -1 || right > viewport + 1 || width < 44 || height < 44) {
        problems.push([el.outerHTML.slice(0, 90), width, height, left, right]);
      }
    }
    return problems;
  })).toEqual([]);
}

for (const [width, height] of [[375, 812], [1440, 900]]) {
  test.describe(width + 'px', () => {
    test.use({ viewport: { width, height }, hasTouch: width === 375, isMobile: width === 375 });

    test('A10 create, reload, revise, browse history and search', async ({ page, app }) => {
      const button = name => page.getByRole('button', { name, exact: true });
      const field = name => page.getByLabel(name, { exact: true });
      const title = 'Ciorbă de legume';
      const revision = title + ' cu ardei';
      const errors = [];
      page.on('pageerror', err => errors.push(err.message));
      await page.goto(app.url);
      await expect(page.getByText(/No recipes yet/i).first()).toBeVisible();
      await checkLayout(page);
      await button('New recipe').first().click();
      await field('Title').fill(title);
      await page.getByRole('combobox', { name: 'Category', exact: true }).selectOption({ label: 'Soups/Broths' });
      await button('Add ingredient').click();
      await field('Name').fill('Bell pepper');
      await field('Amount').fill('1.5');
      await button('Add step').click();
      await field('Instruction').fill('Dice the pepper');
      await checkLayout(page);
      await button('Save recipe').click();
      await expect(button('Edit recipe')).toBeVisible();
      await page.reload();
      await expect(page.getByText(/Dice the pepper/).first()).toBeVisible();
      await checkLayout(page);

      await button('Edit recipe').click();
      await expect(field('Amount')).toHaveValue('1.5');
      await field('Title').fill(revision);
      await button('Save revision').click();
      await expect(field('Version').locator('option')).toHaveCount(2);
      const first = field('Version').locator('option').filter({ hasText: /^Version 1\b/ });
      await field('Version').selectOption({ label: await first.textContent() });
      await expect(page.getByRole('heading', { name: title, exact: true })).toBeVisible();
      await checkLayout(page);

      await button('Back to library').click();
      const link = page.getByRole('link', { name: new RegExp(revision) });
      await expect(link).toBeVisible();
      await checkLayout(page);
      await field('Search recipes').fill('unmatched');
      await expect(page.getByText(/No matching recipes/i).first()).toBeVisible();
      await field('Search recipes').fill('PEPPER');
      await link.click();
      await expect(button('Edit recipe')).toBeVisible();
      expect(errors).toEqual([]);
    });
  });
}

test('Duplicate independently, favorite, archive, and restore from the library', async ({ app, page }) => {
  const original = await app.call('/recipes', 'POST', {
    title: 'Original soup', category_id: 1, ingredients: [{ name: 'Pepper', amount_text: 'to taste' }],
  });
  const button = name => page.getByRole('button', { name, exact: true });
  const originalLink = page.getByRole('link', { name: /Original soup/ });
  const copyLink = page.getByRole('link', { name: /New variation/ });
  await page.goto(app.url);
  await originalLink.click();
  await button('Duplicate').click();
  await expect(page.getByLabel('Amount text', { exact: true })).toHaveValue('to taste');
  await page.getByLabel('Title', { exact: true }).fill('New variation');
  await button('Save recipe').click();
  await expect(page.getByRole('heading', { name: 'New variation' })).toBeVisible();
  await button('Favorite').click();
  await expect(button('Favorite')).toHaveAttribute('aria-pressed', 'true');
  await button('Back to library').click();
  await button('Favorites').click();
  await expect(copyLink).toBeVisible();
  await expect(originalLink).toHaveCount(0);
  await copyLink.click();
  await button('Archive').click();
  await expect(button('Restore')).toBeVisible();
  await button('Back to library').click();
  await button('All recipes').click();
  await expect(originalLink).toBeVisible();
  await expect(copyLink).toHaveCount(0);
  await button('Archived').click();
  await copyLink.click();
  await button('Restore').click();
  await expect(button('Archive')).toBeVisible();
  await button('Back to library').click();
  await button('All recipes').click();
  await expect(copyLink).toBeVisible();
  await expect(originalLink).toBeVisible();
  expect(await app.call('/recipes/' + original.id)).toEqual(original);
});
