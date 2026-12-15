import { expect, test } from '@playwright/test';

test.describe('Claude Local Chat E2E Smoke Suite', () => {
  test('send, stream, persist across reload, switch models, orchestration timeline, inspector, compare, stop, regenerate, edit branch, and errors', async ({
    page,
  }) => {
    await page.goto('/');

    // 1. Send message and verify streaming response + auto-title + persistence across reload
    const composer = page.getByLabel('Message input');
    await expect(composer).toBeVisible();
    await composer.fill('Explain SSE briefly');
    await page.getByLabel('Send message').click();

    const assistantMsg = page.getByTestId('assistant-message').first();
    await expect(assistantMsg).toContainText('Fast Chat & Code (Mock)', {
      timeout: 10000,
    });
    await expect(assistantMsg).toContainText('Hello from', { timeout: 10000 });
    await expect(assistantMsg).toContainText('out tokens', { timeout: 10000 });
    await expect(page.locator('aside nav')).toContainText('Explain SSE briefly', { timeout: 10000 });

    // Reload page and confirm conversation + title persisted in IndexedDB
    await page.reload();
    await expect(page.getByTestId('user-message').first()).toContainText('Explain SSE briefly');
    await expect(page.getByTestId('assistant-message').first()).toContainText(
      'Fast Chat & Code (Mock)',
    );

    // 2. Regenerate on first assistant message (and verify branch switcher 2/2)
    await page.getByLabel('Regenerate response').first().click();
    await expect(page.getByTestId('assistant-message').first()).toContainText('out tokens', {
      timeout: 10000,
    });
    await expect(page.getByText('2/2')).toBeVisible({ timeout: 10000 });

    // 3. Switch model mid-chat to Model B and send a follow-up
    await page.getByLabel('Select AI model').selectOption('model-b');
    await composer.fill('Now answer as Model B');
    await page.getByLabel('Send message').click();
    await expect(page.getByTestId('assistant-message').nth(1)).toContainText(
      'Deep Reasoning & Architect (Mock)',
      { timeout: 10000 },
    );

    // 4. Edit first user message in history and verify < 2/2 > branch switcher
    await page.getByTestId('user-message').first().hover();
    await page.getByRole('button', { name: 'Edit message' }).first().click();
    const editBox = page.getByRole('textbox', { name: 'Edit message' });
    await editBox.fill('Edited prompt version two');
    await page.getByRole('button', { name: 'Save & Resend' }).click();

    await expect(page.getByTestId('user-message').first()).toContainText('Edited prompt version two');
    await expect(page.getByText('2/2').first()).toBeVisible({ timeout: 10000 });
    await page.getByLabel('Previous edited version').click();
    await expect(page.getByTestId('user-message').first()).toContainText('Explain SSE briefly');
    await page.getByLabel('Next edited version').click();

    // 5. Stop mid-stream
    await composer.fill('[mock:slow] Long sequence please');
    await page.getByLabel('Send message').click();
    const stopBtn = page.getByLabel('Stop response');
    await expect(stopBtn).toBeVisible({ timeout: 5000 });
    await stopBtn.click();
    await expect(page.getByText('Stopped').first()).toBeVisible({ timeout: 5000 });

    // 6. Error banner, empty response, and mid-stream interruption
    await composer.fill('[mock:401]');
    await page.getByLabel('Send message').click();
    await expect(page.getByRole('alert').last()).toContainText('AUTH:', { timeout: 10000 });

    await composer.fill('[mock:empty]');
    await page.getByLabel('Send message').click();
    await expect(page.getByText('No response returned by the model.')).toBeVisible({
      timeout: 10000,
    });

    await composer.fill('[mock:mid-error]');
    await page.getByLabel('Send message').click();
    await expect(page.getByText('Response interrupted:')).toBeVisible({ timeout: 10000 });

    // 7. XSS safety check
    await composer.fill('[mock:xss]');
    await page.getByLabel('Send message').click();
    await expect(page.getByText('Testing sanitization safely:')).toBeVisible({ timeout: 10000 });
    const xssRan = await page.evaluate(
      () => (window as unknown as { __xssExecuted?: boolean }).__xssExecuted === true,
    );
    expect(xssRan).toBe(false);

    // 8. Artifacts-lite preview side panel (sandbox without allow-same-origin)
    await composer.fill('[mock:artifact]');
    await page.getByLabel('Send message').click();
    const openArtifactBtn = page.getByRole('button', {
      name: /Open HTML Preview in side panel/i,
    });
    await expect(openArtifactBtn).toBeVisible({ timeout: 10000 });
    await openArtifactBtn.click();
    const panel = page.getByTestId('artifact-panel');
    await expect(panel).toBeVisible();
    const iframeSandbox = await panel.locator('iframe').getAttribute('sandbox');
    expect(iframeSandbox).toBe('allow-scripts');
    expect(iframeSandbox).not.toContain('allow-same-origin');
    const artifactFrame = panel.frameLocator('iframe');
    await expect(artifactFrame.locator('#count')).toHaveText('0', { timeout: 10000 });
    await artifactFrame.locator('#btn').click();
    await expect(artifactFrame.locator('#count')).toHaveText('1', { timeout: 5000 });

    // Edit to v2 in Canvas, apply & verify v2 HTML renders (no blank frame) + console log capture + viewport toggle
    await panel.getByRole('button', { name: 'Canvas' }).click();
    await panel
      .getByLabel('Canvas code editor')
      .fill(
        '<!doctype html><html><body><h1 id="v2-heading">Version Two Ready</h1><script>console.log("v2 booted");</script></body></html>',
      );
    await panel.getByRole('button', { name: /Apply/i }).click();
    await expect(panel.frameLocator('iframe').locator('#v2-heading')).toHaveText('Version Two Ready', {
      timeout: 10000,
    });
    await panel.getByLabel('Toggle sandbox console').click();
    await expect(panel.getByTestId('artifact-console')).toContainText('v2 booted');
    await panel.getByLabel('Mobile width (375px)').click();
    await expect(panel.locator('iframe')).toHaveCSS('width', '375px');

    await page.getByLabel('Close artifact panel').click();

    // 9. New chat + Multi-Agent Parallel DAG Orchestration + Inspector Modal + Auto-Title
    await page.getByTestId('new-chat-button').click();
    await page.getByLabel('Orchestration mode').selectOption('parallel');
    await composer.fill('Design a scalable distributed service with edge-case tests');
    await page.getByLabel('Send message').click();

    const timeline = page.getByTestId('agent-timeline');
    await expect(timeline).toBeVisible({ timeout: 10000 });
    await expect(timeline).toContainText('Agent Activity · parallel', { timeout: 15000 });
    await expect(page.getByTestId('assistant-message').first()).toContainText('out tokens', {
      timeout: 15000,
    });
    await expect(page.locator('aside nav')).toContainText('Design a scalable distributed service', {
      timeout: 10000,
    });

    await timeline.getByRole('button', { name: 'Inspect' }).click();
    const inspector = page.getByTestId('agent-inspector-modal');
    await expect(inspector).toBeVisible();
    await expect(inspector).toContainText('Run ID');
    await inspector.getByRole('button', { name: /Key Pool Health/i }).click();
    await expect(inspector).toContainText('Fast Chat & Code');
    await page.getByLabel('Close inspector').click();

    // 10. New chat + Compare mode (both models side-by-side)
    await page.getByTestId('new-chat-button').click();
    await page.getByLabel('Orchestration mode').selectOption('single');
    await page.getByRole('button', { name: 'Compare', exact: true }).click();
    await composer.fill('Compare models on TypeScript');
    await page.getByLabel('Send message').click();
    const compareView = page.getByTestId('compare-view');
    await expect(compareView).toBeVisible({ timeout: 10000 });
    await expect(compareView).toContainText('Fast Chat & Code (Mock)', {
      timeout: 10000,
    });
    await expect(compareView).toContainText('Deep Reasoning & Architect (Mock)', { timeout: 10000 });

    // Check Reasoning Depth selector and Modes & Models guide modal
    await expect(page.getByLabel('Reasoning depth')).toHaveValue('balanced');
    await page.getByLabel('Modes and models guide').click();
    await expect(page.getByRole('dialog', { name: /Models, Modes, and Depth Guide/i })).toBeVisible();
    await page.getByLabel('Close guide').click();

    // 11. Accessibility sanity checks + Settings modal + Delete active chat
    const a11yAudit = await page.evaluate(() => {
      const htmlLang = document.documentElement.getAttribute('lang');
      const hasMain = Boolean(document.querySelector('main'));
      const hasAside = Boolean(document.querySelector('aside'));
      const liveRegion = document.querySelector('[aria-live="polite"]');
      const positiveTabIndex = document.querySelectorAll('[tabindex]:not([tabindex="0"]):not([tabindex="-1"])').length;
      return { htmlLang, hasMain, hasAside, hasLiveRegion: Boolean(liveRegion), positiveTabIndex };
    });
    expect(a11yAudit).toEqual({
      htmlLang: 'en',
      hasMain: true,
      hasAside: true,
      hasLiveRegion: true,
      positiveTabIndex: 0,
    });

    await page.getByLabel('Open settings').click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await expect(page.getByLabel('System Prompt')).toContainText('helpful, honest, thoughtful');
    await page.getByLabel('Close settings').click();

    const activeRow = page.locator('aside nav li').first();
    await activeRow.hover();
    await activeRow.getByLabel(/Delete/i).click();
  });

  test('slash commands, Deep Research mode, multi-file Canvas/Diff/ZIP, React JSX sandbox, and Projects', async ({
    page,
  }) => {
    await page.goto('/');

    const composer = page.getByLabel('Message input');
    await expect(composer).toBeVisible();

    // 12. Slash commands -> switch to Deep Research + send query
    await composer.fill('/res');
    const slashMenu = page.getByTestId('slash-command-menu');
    await expect(slashMenu).toBeVisible();
    await slashMenu.getByText('/research').click();
    await expect(page.getByLabel('Orchestration mode')).toHaveValue('deep-research');

    await composer.fill('[mock:react-tool] Investigate WebContainers architecture');
    await page.getByLabel('Send message').click();
    const drTimeline = page.getByTestId('agent-timeline').first();
    await expect(drTimeline).toBeVisible({ timeout: 10000 });
    await expect(drTimeline).toContainText('deep-research', { timeout: 15000 });
    await expect(page.getByTestId('assistant-message').first()).toContainText('out tokens', {
      timeout: 15000,
    });

    // 13. Multi-file project bundle + Canvas editor + Diff + ZIP download
    await page.getByTestId('new-chat-button').click();
    await page.getByLabel('Orchestration mode').selectOption('single');
    await composer.fill('[mock:multifile] Build TypeScript project');
    await page.getByLabel('Send message').click();
    const openBundleBtn = page.getByRole('button', { name: /Open Project Bundle/i });
    await expect(openBundleBtn).toBeVisible({ timeout: 10000 });
    await openBundleBtn.click();

    const panel = page.getByTestId('artifact-panel');
    await expect(panel).toBeVisible();
    await expect(panel.getByTestId('artifact-file-tabs')).toBeVisible();

    await panel.getByRole('button', { name: 'Canvas' }).click();
    const editor = panel.getByLabel('Canvas code editor');
    const originalCode = await editor.inputValue();
    await editor.fill(`${originalCode}\n// edited in canvas`);
    await panel.getByRole('button', { name: /Apply/i }).click();
    await panel.getByRole('button', { name: 'Diff' }).click();
    await expect(panel).toContainText('+1');

    const [zipDownload] = await Promise.all([
      page.waitForEvent('download'),
      panel.getByLabel('Download project zip').click(),
    ]);
    expect(zipDownload.suggestedFilename()).toMatch(/\.zip$/);
    await page.getByLabel('Close artifact panel').click();

    // 14. React JSX live sandboxed execution (zero allow-same-origin)
    await composer.fill('[mock:jsx] Interactive JSX counter');
    await page.getByLabel('Send message').click();
    const openJsxBtn = page.getByRole('button', {
      name: /Open React (?:JSX|TSX) Preview in side panel/i,
    });
    await expect(openJsxBtn).toBeVisible({ timeout: 10000 });
    await openJsxBtn.click();

    await expect(panel).toBeVisible();
    const jsxSandbox = await panel.locator('iframe').getAttribute('sandbox');
    expect(jsxSandbox).toBe('allow-scripts');
    expect(jsxSandbox).not.toContain('allow-same-origin');
    const jsxFrame = panel.frameLocator('iframe');
    await expect(jsxFrame.locator('#jsx-count')).toHaveText('0', { timeout: 10000 });
    await jsxFrame.locator('#jsx-inc').click();
    await expect(jsxFrame.locator('#jsx-count')).toHaveText('1', { timeout: 5000 });
    await page.getByLabel('Close artifact panel').click();

    // 15. Projects workspace creation in Settings -> Sidebar filter
    await page.getByLabel('Open settings').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    await dialog.getByRole('button', { name: /Projects \(/i }).click();
    await dialog.getByPlaceholder(/Project name/i).fill('Alpha Workspace');
    await dialog.getByRole('button', { name: 'Create Project' }).click();
    await page.getByLabel('Close settings').click();

    await expect(page.getByLabel('Filter by project workspace')).toContainText('Alpha Workspace');
  });
});
