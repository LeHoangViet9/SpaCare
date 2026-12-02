
const { test, expect } = require('@playwright/test');

const submission = async page =>
  JSON.parse(await page.locator('#last-submission').textContent());

const escapeRegExp = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function openServiceCategory(page, category) {
  const catalog = page.locator('.cashier-catalog');
  const groups = catalog.getByRole('group', { name: 'Nhóm dịch vụ', exact: true });
  const backToGroups = catalog.getByRole('button', { name: '← Các nhóm dịch vụ', exact: true });

  await expect(groups.or(backToGroups)).toBeVisible();

  if (await backToGroups.isVisible()) {
    const activeCategory = (
      await catalog.locator('.cashier-service-groups .section-head strong').textContent()
    )?.trim();

    if (activeCategory === category) {
      return;
    }

    await backToGroups.click();
    await expect(groups).toBeVisible();
  }

  await groups.getByRole('button', {
    name: new RegExp(`^${escapeRegExp(category)}\\s+\\d+\\s+dịch vụ$`)
  }).click();

  await expect(backToGroups).toBeVisible();
}

async function addService(page, name, category = 'QA') {
  await openServiceCategory(page, category);

  const cards = page.locator('.cashier-catalog .cashier-cards');
  await cards.getByRole('button', {
    name: new RegExp(`^${escapeRegExp(name)}(?:\\s|$)`)
  }).click();
}

async function addPurchasedTreatment(page, name) {
  const cards = page.locator('.cashier-catalog .cashier-cards');
  const card = cards.getByRole('button', {
    name: new RegExp(`^${escapeRegExp(name)}(?:\\s|$)`)
  });

  await expect(card).toBeVisible();
  await card.click();
  await expect(card).toHaveAttribute('aria-pressed', 'true');
}

async function selectPerformer(line, name) {
  const field = line.locator('.cashier-performers');
  const toggle = field.getByRole('button');

  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  await field.getByRole('checkbox', { name, exact: true }).check();
  await toggle.click();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
}

async function selectSessionPerformer(line, name) {
  await line.getByLabel('Kĩ thuật viên lượt này')
    .selectOption({ label: name });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');

  await expect(
    page.getByRole('heading', {
      name: 'UI QA · nhân viên theo dòng'
    })
  ).toBeVisible();
});

test('3 service lines keep independent performers without invoice-level staff', async ({ page }) => {
  await addService(page, 'Chăm sóc da QA');
  await addService(page, 'Gội đầu QA');
  await addService(page, 'Massage QA');

  const lines = page.locator('.cashier-service-line');

  await expect(lines).toHaveCount(3);

  await selectPerformer(lines.nth(0), 'Nhân viên An');
  await selectPerformer(lines.nth(1), 'Nhân viên Bình');
  await selectPerformer(lines.nth(2), 'Nhân viên An');

  await expect(
    lines.nth(0).locator('.cashier-performers button')
  ).toContainText('Nhân viên An');

  await expect(
    lines.nth(1).locator('.cashier-performers button')
  ).toContainText('Nhân viên Bình');

  await expect(
    lines.nth(2).locator('.cashier-performers button')
  ).toContainText('Nhân viên An');

  await page.getByRole('button', {
    name: 'Lưu toàn bộ giỏ'
  }).click();

  await expect(
    page.locator('#last-submission')
  ).not.toHaveText('');

  const saved = await submission(page);

  expect(saved.action).toBe('serviceInvoice');

  // Không bắt buộc chọn nhân viên cấp hóa đơn.
  expect(saved.values.staffId).toBeUndefined();

  // Mỗi dịch vụ có kỹ thuật viên riêng.
  expect(
    saved.values.items.map(row => row.performerId)
  ).toEqual([
    'bbbbbbbbbbbbbbbbbbbbbbbb',
    'cccccccccccccccccccccccc',
    'bbbbbbbbbbbbbbbbbbbbbbbb'
  ]);

  // Danh sách kỹ thuật viên trên từng dòng được lưu riêng.
  expect(
    saved.values.items.map(row => row.performerIds)
  ).toEqual([
    ['bbbbbbbbbbbbbbbbbbbbbbbb'],
    ['cccccccccccccccccccccccc'],
    ['bbbbbbbbbbbbbbbbbbbbbbbb']
  ]);
});

test('purchased treatment and standalone service preserve separate performers', async ({ page }) => {
  await page.getByRole('button', {
    name: 'Dùng gói đã mua',
    exact: true
  }).click();

  await addPurchasedTreatment(page, 'Liệu trình synthetic QA');

  const sessionLine = page.locator('.cashier-service-line').filter({
    hasText: 'Liệu trình synthetic QA'
  });

  await expect(sessionLine).toBeVisible();

  await selectSessionPerformer(sessionLine, 'Nhân viên An');
  await expect(sessionLine.getByLabel('Kĩ thuật viên lượt này'))
    .toHaveValue('bbbbbbbbbbbbbbbbbbbbbbbb');

  await page.getByRole('button', {
    name: 'Dịch vụ lẻ',
    exact: true
  }).click();

  await addService(page, 'Gội đầu QA');

  const serviceLine = page.locator('.cashier-service-line').filter({
    hasText: 'Gội đầu QA'
  });

  await expect(serviceLine).toBeVisible();

  await selectPerformer(serviceLine, 'Nhân viên Bình');

  await page.getByRole('button', {
    name: 'Lưu toàn bộ giỏ'
  }).click();

  await expect(
    page.locator('#last-submission')
  ).not.toHaveText('');

  const saved = await submission(page);

  expect(saved.action).toBe('invoice');

  // Không bắt buộc chọn nhân viên cấp hóa đơn.
  expect(saved.values.staffId).toBeUndefined();

  // Kỹ thuật viên của lượt dùng gói.
  expect(saved.values.treatments).toHaveLength(1);

  expect(saved.values.treatments[0].performerId)
    .toBe('bbbbbbbbbbbbbbbbbbbbbbbb');

  // Kỹ thuật viên của dịch vụ lẻ bổ sung.
  expect(saved.values.additionalServices).toHaveLength(1);

  expect(saved.values.additionalServices[0].performerId)
    .toBe('cccccccccccccccccccccccc');

  expect(saved.values.additionalServices[0].performerIds)
    .toEqual(['cccccccccccccccccccccccc']);
});

test('mobile cart has no horizontal overflow and performer controls remain touchable', async ({ page }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'mobile',
    'mobile-only layout assertion'
  );

  await addService(page, 'Chăm sóc da QA');
  await addService(page, 'Gội đầu QA');

  const lines = page.locator('.cashier-service-line');

  await expect(lines).toHaveCount(2);

  const buttons = lines.locator('.cashier-performers button');

  await expect(buttons).toHaveCount(2);

  const viewportWidth = await page.evaluate(
    () => window.innerWidth
  );

  for (let index = 0; index < 2; index++) {
    const box = await buttons.nth(index).boundingBox();

    expect(box).not.toBeNull();
    expect(box.height).toBeGreaterThanOrEqual(40);
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewportWidth);
  }

  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth
    )
  ).toBe(true);

  await selectPerformer(lines.nth(0), 'Nhân viên An');

  await expect(buttons.nth(0))
    .toContainText('Nhân viên An');
});
