import { test, expect, GREENHOUSE_HOST, ASHBY_HOST, LEVER_HOST, ATS_HOST } from './support/fixtures.js';

const PROFILE = { fullName: 'Test Applicant', email: 'test@example.com' };

test('Greenhouse review badge contains its full label in narrow panels', async ({ kr }) => {
  await kr.seed({ apiKey: '', profile: PROFILE, settings: { autoContinue: false, autoSubmit: false } });
  const page = await kr.context.newPage();
  await page.setViewportSize({ width: 457, height: 700 });
  await page.goto(kr.fixtureUrl('final-application-submit-fixture.html', GREENHOUSE_HOST, '?ats=greenhouse'));
  await kr.openPanel(page);
  await page.locator('#kr-autofill-btn').click();

  const badge = page.locator('.kr-wf-badge-done');
  await expect(badge).toHaveText('READY FOR REVIEW');
  for (const width of [457, 360, 280]) {
    await page.setViewportSize({ width, height: 700 });
    const fits = await badge.evaluate(element => {
      const range = document.createRange();
      range.selectNodeContents(element);
      const contents = range.getBoundingClientRect();
      const border = element.getBoundingClientRect();
      const row = element.parentElement.getBoundingClientRect();
      return contents.left >= border.left && contents.right <= border.right
        && contents.top >= border.top && contents.bottom <= border.bottom
        && border.left >= row.left && border.right <= row.right;
    });
    expect(fits, `review badge fits at a ${width}px viewport`).toBe(true);
  }
});

for (const autoSubmit of [false, true]) {
  test(`Greenhouse ignores removed failed fields at submission with Auto Submit ${autoSubmit ? 'on' : 'off'}`, async ({ kr }) => {
    await kr.seed({ apiKey: '', profile: { ...PROFILE, savedAnswers: { 'Old conditional question': 'Test answer' } }, settings: { autoContinue: true, autoSubmit } });
    const page = await kr.context.newPage();
    await page.goto(kr.fixtureUrl('final-application-submit-fixture.html', GREENHOUSE_HOST, '?ats=greenhouse&stale'));
    await kr.openPanel(page);
    await page.locator('#kr-autofill-btn').click();
    if (!autoSubmit) {
      await expect(page.locator('#kr-autofill-btn')).toHaveText('Submit Application');
      await expect(page.locator('#kr-main-panel')).toContainText('0 FAILED');
      await page.locator('#kr-autofill-btn').click();
    }
    await expect(page.locator('body')).toHaveAttribute('data-submissions', '1');
    await expect(page.locator('#kr-autofill-btn')).toHaveText('Submitted');
    expect(kr.openrouter.requests).toHaveLength(0);
  });
}

for (const [ats, host] of [
  ['greenhouse', GREENHOUSE_HOST], ['ashby', ASHBY_HOST], ['lever', LEVER_HOST], ['generic', ATS_HOST],
]) {
  for (const autoContinue of [false, true]) {
    test(`${ats}: final form fills and reaches review with Auto Continue ${autoContinue ? 'on' : 'off'}`, async ({ kr }) => {
      await kr.seed({ apiKey: ats === 'generic' ? 'sk-or-v1-e2e-test-key' : '', profile: PROFILE, settings: { autoContinue, autoSubmit: false } });
      const page = await kr.context.newPage();
      await page.goto(kr.fixtureUrl('final-application-submit-fixture.html', host, `?ats=${ats}`));
      await kr.openPanel(page);
      await page.locator('#kr-autofill-btn').click();

      if (ats === 'lever') await expect(page.locator('#name')).toHaveValue(PROFILE.fullName);
      else {
        await expect(page.locator('#first_name')).toHaveValue('Test');
        await expect(page.locator('#last_name')).toHaveValue('Applicant');
      }
      await expect(page.locator('#email')).toHaveValue(PROFILE.email);
      await expect(page.locator('#kr-main-panel')).toContainText('READY FOR REVIEW');
      await expect(page.locator('#kr-main-panel')).toContainText('Page filled. Review your answers, then submit the application.');
      await expect(page.locator('#kr-main-panel')).not.toContainText('No Next or Continue');
      await expect(page.locator('body')).toHaveAttribute('data-submissions', '0');
      await expect(page.locator('#kr-autofill-btn')).toHaveText('Submit Application');
      await page.locator('#kr-autofill-btn').click();
      await expect(page.locator('body')).toHaveAttribute('data-submissions', '1');
      await expect(page.locator('#kr-autofill-btn')).toHaveText('Submitted');
      await expect(page.locator('#kr-autofill-btn')).toBeDisabled();
      expect((await kr.readStorage('kr:settings')).autoSubmit).toBe(false);
      expect(kr.openrouter.requests).toHaveLength(0);
    });
  }

  test(`${ats}: opt-in Auto Submit fills the final form and submits once`, async ({ kr }) => {
    await kr.seed({ apiKey: ats === 'generic' ? 'sk-or-v1-e2e-test-key' : '', profile: PROFILE, settings: { autoContinue: true, autoSubmit: true } });
    const page = await kr.context.newPage();
    await page.goto(kr.fixtureUrl('final-application-submit-fixture.html', host, `?ats=${ats}`));
    await kr.openPanel(page);
    await page.locator('#kr-autofill-btn').click();

    await expect(page.locator('#kr-main-panel')).toContainText('Submitting in');
    await expect(page.locator('body')).toHaveAttribute('data-submissions', '1');
    await expect(page.locator('#kr-main-panel')).toContainText('SUBMITTED');
    expect(kr.openrouter.requests).toHaveLength(0);
  });
}
