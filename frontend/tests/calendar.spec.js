import { expect, gotoUnlocked, savedEntry, test } from './helpers/fixtures.js';

// AI source: OpenAI Codex, prompted by Mario Scotto.
// Generated contribution: Calendar behavior and narrow-screen browser tests.
// Request context: Calendar with a default list view and monthly, weekly and daily views.
// Implementation prompt: "Can you create the calendar feature for me please?"
test('calendar groups entries by journal date and opens the existing entry page', async ({
  page,
  api,
}) => {
  await page.clock.setFixedTime(new Date('2026-10-14T16:00:00Z'));
  api.entries = [
    { ...savedEntry, content: 'Two words' },
    { ...savedEntry, id: 'entry-2', title: 'Evening', content: 'Hi 🌙' },
    { ...savedEntry, id: 'entry-3', title: 'Tomorrow', date: '2026-10-15', content: 'Later' },
  ];
  await gotoUnlocked(page, '/');
  await expect(page.getByRole('heading', { name: 'Journal entries' })).toBeVisible();
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await expect(page.getByRole('button', { name: 'Month', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const date = page.getByRole('button', {
    name: 'October 14, 2026, 2 entries, 3 words · 13 characters',
  });
  await expect(date).toHaveAttribute('aria-current', 'date');
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByRole('heading', { name: 'September 2026' })).toBeVisible();
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await date.click();
  await expect(page.getByRole('button', { name: 'Day', exact: true })).toBeFocused();
  await expect(page.getByRole('heading', { name: 'October 14, 2026' })).toBeVisible();
  await expect(page.getByText('3 words · 13 characters')).toBeVisible();
  await expect(page.getByRole('link', { name: /A quiet morning/ })).toBeVisible();
  await expect(page.getByRole('link', { name: /Tomorrow/ })).toHaveCount(0);

  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(page.getByRole('link', { name: /Tomorrow/ })).toBeVisible();
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Evening' })).toBeVisible();
  await page.getByRole('button', { name: 'Next week' }).click();
  await expect(page.getByRole('link', { name: 'Evening' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Previous week' }).click();
  await page.getByRole('link', { name: 'Evening' }).click();
  await expect(page).toHaveURL(/\/entries\/entry-2$/);
});

test('calendar fits a narrow screen and can return to the list', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await page.clock.setFixedTime(new Date('2026-10-14T16:00:00Z'));
  await gotoUnlocked(page, '/');
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await expect(page.getByRole('heading', { name: 'October 2026' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole('button', { name: 'Week', exact: true }).click();
  await expect(page.getByRole('link', { name: 'A quiet morning' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.getByRole('button', { name: 'List view' }).click();
  await expect(page.getByRole('heading', { name: 'Journal entries' })).toBeVisible();
});

test('the Muse title link returns to the entry list from the calendar and an entry', async ({
  page,
}) => {
  await gotoUnlocked(page, '/');
  const muse = page.getByRole('link', { name: 'Muse', exact: true });
  await page.getByRole('button', { name: 'Calendar view' }).click();
  await expect(page.getByRole('heading', { name: 'Journal calendar' })).toBeVisible();
  await muse.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'Journal entries' })).toBeVisible();

  await page.getByRole('link', { name: /A quiet morning/ }).click();
  await expect(page).toHaveURL('/entries/entry-1');
  await muse.click();
  await expect(page).toHaveURL('/');
  await expect(page.getByRole('heading', { name: 'Journal entries' })).toBeVisible();
});
