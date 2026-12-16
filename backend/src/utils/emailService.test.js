import { describe, it, expect, vi, beforeEach } from "vitest";

// The real email HTML is built; only the SMTP transport is replaced.
const { sendMail } = vi.hoisted(() => ({ sendMail: vi.fn().mockResolvedValue({}) }));
vi.mock("nodemailer", () => ({ default: { createTransport: () => ({ sendMail }) } }));
vi.mock("./logger.js", () => ({ logToFile: vi.fn() }));

const { sendPasswordResetEmail } = await import("./emailService.js");

const sentHtml = () => sendMail.mock.calls[0][0].html;

describe("sendPasswordResetEmail", () => {
  beforeEach(() => sendMail.mockClear());

  it("appends the participant's link token to the reset link unchanged", async () => {
    await sendPasswordResetEmail("p@test.com", "https://app.example.org/#/reset-password/abc", "e2e2e2e2", "en");

    expect(sentHtml()).toContain('href="https://app.example.org/#/reset-password/abc?returnToken=e2e2e2e2"');
  });

  it("encodes a protocolToken that tries to add its own link to the email", async () => {
    // protocolToken comes straight from the forgot-password request body.
    const injected = 'x"><a href="https://evil.example">Click here</a><span x="';

    await sendPasswordResetEmail("p@test.com", "https://app.example.org/#/reset-password/abc", injected, "en");

    const html = sentHtml();
    expect(html).not.toContain("https://evil.example");
    expect(html.match(/<a /g)).toHaveLength(1);
    expect(html).toContain(`?returnToken=${encodeURIComponent(injected)}"`);
  });
});
