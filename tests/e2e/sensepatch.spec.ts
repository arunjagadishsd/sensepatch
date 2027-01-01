import { expect, test } from "playwright/test";

test.describe("SensePatch Studio E2E", () => {
  test("loads presets, runs axe-core + focus-trap audit, walks focus, accepts custom HTML, and exports diff", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    const consoleErrors: string[] = [];
    const focusPolicyWarnings: string[] = [];
    const pageErrors: string[] = [];

    page.on("console", (msg) => {
      const text = msg.text();
      if (msg.type() === "error") {
        consoleErrors.push(text);
      }
      if (/focus-without-user-activation/i.test(text)) {
        focusPolicyWarnings.push(text);
      }
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    // 1. Zero-login load on `/` within 20s, title contains `SensePatch`
    await page.goto("/", { waitUntil: "domcontentloaded", timeout: 20_000 });
    await expect(page).toHaveTitle(/SensePatch/i);
    await expect(page.getByText(/Live Accessibility Compiler/i)).toBeVisible();

    // Wait for sandboxed iframe to load and initial audit findings to populate
    const iframe = page.locator('iframe[aria-label="SensePatch Live Preview"]');
    await expect(iframe).toBeVisible();

    // Header pill must not expose raw Decision 2 token jargon by default
    await expect(page.getByText(/Decision 2: 0 out tok/i)).toHaveCount(0);

    // Voice toggle is always visible before clicking Experience Barrier and toggles cleanly
    const voiceBtn = page.getByRole("button", { name: /^Voice on$/i });
    await expect(voiceBtn).toBeVisible();
    await voiceBtn.click();
    await expect(page.getByRole("button", { name: /^Voice off$/i })).toBeVisible();
    await page.getByRole("button", { name: /^Voice off$/i }).click();
    await expect(page.getByRole("button", { name: /^Voice on$/i })).toBeVisible();

    // Telemetry popover opens on click and closes with Escape
    await page.getByRole("button", { name: /Runtime telemetry details/i }).click();
    await expect(page.getByRole("region", { name: /Runtime telemetry breakdown/i })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("region", { name: /Runtime telemetry breakdown/i })).toHaveCount(0);

    // 2. Audit Findings populate with plain-English accessibility issues + keyboard traps
    await expect(page.getByRole("tab", { name: /Audit Findings/i })).toBeVisible();
    await expect(
      page.getByText(/Page language is missing|html-has-lang|language of page/i).first()
    ).toBeVisible({
      timeout: 15_000,
    });
    await expect(
      page.getByText(/Keyboard Traps|Keyboard users get trapped|focus trap|modal/i).first()
    ).toBeVisible({
      timeout: 15_000,
    });

    // 3. Switch across all 3 preset pills
    await page.getByRole("button", { name: /Transit Pass/i }).click();
    await expect(iframe).toBeVisible();
    await page.waitForTimeout(400);

    await page.getByRole("button", { name: /Event Checkout/i }).click();
    await page.waitForTimeout(400);

    await page.getByRole("button", { name: /Utility Aid/i }).click();
    await page.waitForTimeout(400);

    // 4. Experience Barrier Tab-walker enters the popup, detects trap, and blocks Escape with 0 console errors
    const experienceBtn = page.getByRole("button", { name: /Experience Barrier/i });
    await expect(experienceBtn).toBeVisible();
    await experienceBtn.click();
    // Experience Barrier mode is active before any patch is compiled
    await expect(
      page.getByRole("button", { name: /Stop Experience Barrier mode/i })
    ).toBeVisible();
    await expect(page.getByRole("button", { name: /Next \(Tab\)/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Activate \(Enter\)/i })).toBeVisible();
    await expect(page.getByRole("button", { name: /Try Escape/i })).toBeVisible();
    const voiceCommandInput = page.getByLabel(/^Voice command$/i);
    await expect(voiceCommandInput).toBeVisible();
    await expect(
      page.getByText(/No label|Vague link|button|link|input/i).first()
    ).toBeVisible({ timeout: 10_000 });

    const banner = page.getByRole("status");
    // Utility Aid's pre-patch Print control is an unlabeled icon button, so Click Print fails safely
    await page.getByRole("button", { name: /^Click Print$/i }).click();
    await expect(banner).toContainText(/Voice command failed/i, { timeout: 5_000 });

    const nextTabBtn = page.getByRole("button", { name: /Next \(Tab\)/i });
    const activateBtn = page.getByRole("button", { name: /Activate \(Enter\)/i });
    for (let i = 0; i < 8; i += 1) {
      const text = (await banner.textContent()) ?? "";
      if (/Review Cutoff Rules/i.test(text)) break;
      await nextTabBtn.click();
      await page.waitForTimeout(100);
    }
    await expect(banner).toContainText(/Review Cutoff Rules/i);
    await activateBtn.click();
    await expect(banner).toContainText(/Inside popup/i, { timeout: 5_000 });
    await expect(banner).toContainText(/Escape blocked|Incomplete dismissal|TRAPPED/i, { timeout: 5_000 });
    await page.getByRole("button", { name: /Try Escape/i }).click();
    await expect(banner).toContainText(/Escape blocked!/i, { timeout: 5_000 });

    // 4b. Compile Verified Patch and verify Escape closes popup + restores focus to Review Cutoff Rules
    await page.getByRole("button", { name: /2\. Compile Verified Patch/i }).click();
    await expect(
      page.getByText(/Barriers fixed|Needs human review \(|All automated checks pass/i).first()
    ).toBeVisible({
      timeout: 45_000,
    });
    await expect(banner).toHaveCount(0, { timeout: 5_000 });
    await experienceBtn.click();
    await expect(nextTabBtn).toBeVisible({ timeout: 5_000 });
    for (let i = 0; i < 12; i += 1) {
      const text = (await banner.textContent()) ?? "";
      if (/Review Cutoff Rules/i.test(text)) break;
      await nextTabBtn.click();
      await page.waitForTimeout(100);
    }
    await expect(banner).toContainText(/Review Cutoff Rules/i);
    await activateBtn.click();
    await expect(banner).toContainText(/Inside popup/i, { timeout: 5_000 });
    await page.getByRole("button", { name: /Try Escape/i }).click();
    await expect(banner).not.toContainText(/Inside popup/i, { timeout: 5_000 });
    await expect(banner).not.toContainText(/Escape blocked!/i);
    await expect(banner).toContainText(/Review Cutoff Rules/i, { timeout: 5_000 });

    // 5. Paste Custom HTML modal opens, accepts partial HTML snippet, applies without crashing
    await page.getByRole("button", { name: /Paste Custom HTML/i }).first().click();
    const customTextarea = page.getByRole("dialog").locator("textarea");
    await expect(customTextarea).toBeVisible();
    await customTextarea.fill(
      '<main><h1>Custom Civic Notice</h1><p style="color:#999;background:#fff">Low contrast note</p><a href="#next">Click here</a></main>'
    );
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Audit Custom HTML/i })
      .first()
      .click();
    await expect(iframe).toBeVisible();

    // 6. Verified Diff & Export tab renders and triggers `.diff` download
    await page.getByRole("tab", { name: /Verified Diff/i }).click();
    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /\.diff/i }).first().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.diff$/i);

    // agents.json export button downloads a JSON manifest with a descriptive filename
    const agentsDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /agents\.json/i }).click();
    const agentsDownload = await agentsDownloadPromise;
    const agentsFilename = agentsDownload.suggestedFilename();
    expect(agentsFilename).toMatch(/\.json$/i);
    expect(agentsFilename).toMatch(/agents\.json$/i);

    // 7. Zero uncaught console.error / pageerror / focus-without-user-activation events
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(focusPolicyWarnings).toEqual([]);
  });
});
