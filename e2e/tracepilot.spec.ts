import { expect, test } from "@playwright/test";

test("full TracePilot investigation, patch approval, and draft PR flow in browser", async ({
  page,
}) => {
  await page.goto("/");

  // 1. Verify API health badge renders
  await expect(page.getByText(/API: ok/)).toBeVisible();

  // 2. Register a new user
  await page.getByRole("button", { name: /Need an account\? Register/i }).click();
  await page.getByPlaceholder("Email").fill("e2e@example.com");
  await page.getByPlaceholder("Display name").fill("E2E Engineer");
  await page.getByPlaceholder("Password (min 8 chars)").fill("password-1234");
  await page.getByRole("button", { name: "Register" }).click();

  await expect(page.getByRole("button", { name: /Sign Out/i })).toBeVisible();

  // 3. Create workspace
  await page.getByPlaceholder("New workspace name").fill("Core Checkout");
  await page.getByRole("button", { name: "Create Workspace" }).click();
  await expect(page.getByText(/Workspace "Core Checkout" created/i)).toBeVisible();

  // 4. Connect & index repository
  await page.getByRole("button", { name: /Connect & Index Repo/i }).click();
  await expect(
    page.getByText("acme/checkout-service", { exact: true }),
  ).toBeVisible();

  // 5. Upload & redact synthetic logs
  await page.getByRole("button", { name: /Upload & Redact Logs/i }).click();
  await expect(
    page.getByText(/Uploaded and redacted synthetic log dataset/i),
  ).toBeVisible();

  // 6. Run incident investigation
  await page.getByRole("button", { name: "Run Investigation" }).click();
  await expect(page.getByText("3. Investigation Report")).toBeVisible();
  await expect(page.getByText(/Observed Facts/i)).toBeVisible();
  await expect(page.getByText(/Leading/i)).toBeVisible();
  // Ensure secret in log was redacted in the Investigation Report
  const reportSection = page.locator("section", {
    hasText: "3. Investigation Report",
  });
  await expect(reportSection).not.toContainText("demo-secret-token-123");
  await expect(reportSection).toContainText("[REDACTED]");

  // 7. Propose patch, approve, and create Draft PR
  await page.getByRole("button", { name: "Propose Patch" }).click();
  await expect(page.getByText(/4\. Patch Proposal/i)).toBeVisible();

  await page.getByRole("button", { name: "Approve Patch" }).click();
  await expect(page.getByText(/Patch approved by human reviewer/i)).toBeVisible();

  await page.getByRole("button", { name: /Approve & Create Draft PR/i }).click();
  await expect(page.getByText(/Draft PR Created:/i).first()).toBeVisible();

  // 8. Check Logs & Code tab and Audit Trail tab
  await page.getByRole("button", { name: /Logs \(\d+\) & Code/i }).click();
  await expect(page.getByText(/src\/payment\.ts/).first()).toBeVisible();

  await page.getByRole("button", { name: /Audit Trail/i }).click();
  await expect(page.getByText(/pull_request\.draft_created/).first()).toBeVisible();
});
