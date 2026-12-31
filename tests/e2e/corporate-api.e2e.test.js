import { describe, expect, it } from "vitest";

const baseUrl = process.env.CORPORATE_E2E_BASE_URL;
const bearerToken = process.env.CORPORATE_E2E_BEARER_TOKEN;
const organizationId = process.env.CORPORATE_E2E_ORGANIZATION_ID;
const foreignOrganizationId = process.env.CORPORATE_E2E_FOREIGN_ORGANIZATION_ID;
const frontendOrigin = process.env.CORPORATE_E2E_FRONTEND_ORIGIN;
const configured = Boolean(baseUrl && bearerToken && organizationId && foreignOrganizationId);

function endpoint(path) {
  return new URL(path, baseUrl).toString();
}

describe.skipIf(!configured)("corporate API authenticated preview E2E", () => {
  it("accepts a real Clerk bearer session and returns the member organization's overview", async () => {
    const response = await fetch(endpoint(`/api/v1/organizations/${encodeURIComponent(organizationId)}/overview`), {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });

    expect(response.status).toBe(200);
    const payload = await response.json();
    expect(payload).toHaveProperty("data");
  });

  it("rejects the same authenticated user from an organization they do not belong to", async () => {
    const response = await fetch(endpoint(`/api/v1/organizations/${encodeURIComponent(foreignOrganizationId)}/overview`), {
      headers: { Authorization: `Bearer ${bearerToken}` },
    });

    expect(response.status).toBe(403);
  });

  it("rejects a malformed Clerk bearer token", async () => {
    const response = await fetch(endpoint(`/api/v1/organizations/${encodeURIComponent(organizationId)}/overview`), {
      headers: { Authorization: "Bearer not-a-valid-clerk-session-token" },
    });

    expect(response.status).toBe(401);
  });

  it("rejects a request without a session", async () => {
    const response = await fetch(endpoint(`/api/v1/organizations/${encodeURIComponent(organizationId)}/overview`));
    expect(response.status).toBe(401);
  });

  it.skipIf(!frontendOrigin)("allows CORS only for the configured corporate frontend origin", async () => {
    const response = await fetch(endpoint(`/api/v1/organizations/${encodeURIComponent(organizationId)}/overview`), {
      method: "OPTIONS",
      headers: { Origin: frontendOrigin, "Access-Control-Request-Method": "GET" },
    });

    expect(response.headers.get("access-control-allow-origin")).toBe(frontendOrigin);
  });
});
