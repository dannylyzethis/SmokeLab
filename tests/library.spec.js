import { expect, test } from './fixture.js';

// Check rendered bounds, including controls that might be clipped by a container.
async function checkLayout(page) {
  await expect.poll(() => page.evaluate(() => {
    const viewport = document.documentElement.clientWidth;
    const problems = [];
    if (document.documentElement.scrollWidth > viewport) problems.push('horizontal scroll');
    for (const el of document.querySelectorAll('button, a[href], input, textarea, select')) {
      const { width, height, left, right } = el.getBoundingClientRect();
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
      await field('Category').selectOption({ label: 'Soups/Broths' });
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
