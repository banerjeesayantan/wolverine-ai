import { afterAll, describe, expect, it } from "vitest";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { summarizeBudgetUsage } from "@/lib/corporate/budgets";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 4 });

async function fixture(run) {
  const client = await pool.connect();
  const ids = {
    userA: randomUUID(), userB: randomUUID(),
    orgA: randomUUID(), orgB: randomUUID(),
    memberA: randomUUID(), memberB: randomUUID(),
    deptA: randomUUID(), deptA2: randomUUID(), deptB: randomUUID(),
    budgetA: randomUUID(), projectA: randomUUID(), vendorA: randomUUID(), vendorB: randomUUID(),
  };
  try {
    await client.query("BEGIN");
    for (const [key, suffix] of [["userA", "a"], ["userB", "b"]]) {
      await client.query(
        'INSERT INTO "users" ("id", "clerkUserId", "email", "updatedAt") VALUES ($1, $2, $3, NOW())',
        [ids[key], `tenant-${suffix}-${ids[key]}`, `tenant-${suffix}-${ids[key]}@example.test`],
      );
    }
    await client.query('INSERT INTO "Organization" ("id", "ownerId", "name") VALUES ($1, $2, $3), ($4, $5, $6)', [
      ids.orgA, ids.userA, "Tenant A", ids.orgB, ids.userB, "Tenant B",
    ]);
    await client.query(
      `INSERT INTO "organization_members" ("id", "organizationId", "userId", "role", "status", "updatedAt") VALUES ($1,$2,$3,'OWNER','ACTIVE',NOW()),($4,$5,$6,'OWNER','ACTIVE',NOW())`,
      [ids.memberA, ids.orgA, ids.userA, ids.memberB, ids.orgB, ids.userB],
    );
    await client.query(
      'INSERT INTO "Department" ("id", "organizationId", "name", "budgetMinor") VALUES ($1,$2,$3,100000),($4,$5,$6,100000),($7,$8,$9,100000)',
      [ids.deptA, ids.orgA, "A Department", ids.deptB, ids.orgB, "B Department", ids.deptA2, ids.orgA, "A Second Department"],
    );
    await client.query(
      `INSERT INTO "corporate_budget_plans" ("id","organizationId","name","fiscalYear","periodStart","periodEnd","currency","totalMinor","status","version","idempotencyKey","createdById","updatedAt") VALUES ($1,$2,$3,2027,NOW()-INTERVAL '1 day',NOW()+INTERVAL '1 year','USD',100000,'DRAFT',1,$4,$5,NOW())`,
      [ids.budgetA, ids.orgA, "A Budget", `budget-${ids.budgetA}`, ids.userA],
    );
    await run(client, ids);
  } finally {
    await client.query("ROLLBACK");
    client.release();
  }
}

async function expectConstraintViolation(client, sql, params, constraint) {
  await client.query("SAVEPOINT tenant_check");
  try {
    await client.query(sql, params);
    throw new Error(`Expected constraint ${constraint} to reject the write`);
  } catch (error) {
    if (error.message?.startsWith("Expected constraint")) throw error;
    expect(error.code).toBe("23514");
    expect(error.constraint).toBe(constraint);
  } finally {
    await client.query("ROLLBACK TO SAVEPOINT tenant_check");
    await client.query("RELEASE SAVEPOINT tenant_check");
  }
}

describe("corporate tenant integrity constraints", () => {
  it("rejects an expense that references another organization's department", async () => {
    await fixture(async (c, ids) => {
      await expectConstraintViolation(c,
        `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',NOW(),'USD',1000,$5,NOW())`,
        [randomUUID(), ids.orgA, ids.deptB, ids.userA, randomUUID()],
        "expense_department_same_organization",
      );
    });
  });

  it("rejects an expense submitted by a user who is not an active member of its organization", async () => {
    await fixture(async (c, ids) => {
      await expectConstraintViolation(c,
        `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',NOW(),'USD',1000,$5,NOW())`,
        [randomUUID(), ids.orgA, ids.deptA, ids.userB, randomUUID()],
        "expense_submitter_active_member",
      );
    });
  });

  it("rejects an approval event whose actor belongs to another organization", async () => {
    await fixture(async (c, ids) => {
      const expenseId = randomUUID();
      await c.query(
        `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',NOW(),'USD',1000,$5,NOW())`,
        [expenseId, ids.orgA, ids.deptA, ids.userA, randomUUID()],
      );
      await expectConstraintViolation(c,
        `INSERT INTO "ExpenseEvent" ("id","expenseId","actorId","decision","reason","idempotencyKey") VALUES ($1,$2,$3,'APPROVED','Reviewed',$4)`,
        [randomUUID(), expenseId, ids.userB, randomUUID()],
        "expense_event_actor_same_organization",
      );
    });
  });

  it("rejects a budget allocation to a department in another organization", async () => {
    await fixture(async (c, ids) => {
      await expectConstraintViolation(c,
        'INSERT INTO "corporate_budget_allocations" ("id","budgetPlanId","departmentId","allocatedMinor","updatedAt") VALUES ($1,$2,$3,1000,NOW())',
        [randomUUID(), ids.budgetA, ids.deptB],
        "budget_allocation_same_organization",
      );
    });
  });

  it("rejects budget revisions written by a user outside the budget organization", async () => {
    await fixture(async (c, ids) => {
      await expectConstraintViolation(c,
        `INSERT INTO "corporate_budget_revisions" ("id","budgetPlanId","version","action","totalMinor","allocations","snapshot","reason","actorId","idempotencyKey") VALUES ($1,$2,1,'CREATE',100000,'[]'::jsonb,'{}'::jsonb,'Initial',$3,$4)`,
        [randomUUID(), ids.budgetA, ids.userB, randomUUID()],
        "budget_revision_actor_same_organization",
      );
    });
  });

  it("reconciles budget actuals and commitments only from in-period expenses in the budget currency", async () => {
    await fixture(async (c, ids) => {
      const rows = [
        ["approved", "USD", 12_500, "NOW()"],
        ["pending", "USD", 5_000, "NOW()"],
        ["rejected", "USD", 9_000, "NOW()"],
        ["approved", "EUR", 7_000, "NOW()"],
        ["approved", "USD", 3_000, "NOW()-INTERVAL '3 days'"],
      ];
      for (const [status, currency, amountMinor, dateExpression] of rows) {
        await c.query(
          `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","status","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',${dateExpression},$5,$6,$7,$8,NOW())`,
          [randomUUID(), ids.orgA, ids.deptA, ids.userA, currency, amountMinor, status, randomUUID()],
        );
      }
      const result = await c.query(
        'SELECT "departmentId", "amountMinor", "status" FROM "Expense" WHERE "organizationId"=$1 AND "currency"=\'USD\' AND "expenseDate">=NOW()-INTERVAL \'1 day\' AND "expenseDate"<=NOW()+INTERVAL \'1 year\' AND "status" IN (\'approved\',\'pending\',\'in_review\',\'flagged\')',
        [ids.orgA],
      );
      const usage = summarizeBudgetUsage(
        [{ departmentId: ids.deptA, allocatedMinor: 100_000 }],
        result.rows,
      );
      expect(usage.actualMinor).toBe(12_500n);
      expect(usage.committedMinor).toBe(5_000n);
      expect(usage.departments[0].remainingMinor).toBe(82_500n);
    });
  });

  it("rejects an expense policy managed by a user outside the organization", async () => {
    await fixture(async (c, ids) => {
      await expectConstraintViolation(c,
        'INSERT INTO "corporate_expense_policies" ("id","organizationId","maxExpenseMinor","allowedCategories","version","createdById","updatedById","updatedAt") VALUES ($1,$2,10000,ARRAY[\'Travel\']::TEXT[],1,$3,$3,NOW())',
        [randomUUID(), ids.orgA, ids.userB],
        "expense_policy_actor_same_organization",
      );
    });
  });

  it("enforces vendor actor and expense vendor tenant boundaries", async () => {
    await fixture(async (client, ids) => {
      for (const [vendorId, organizationId, actorId, suffix] of [
        [ids.vendorA, ids.orgA, ids.userA, "A"],
        [ids.vendorB, ids.orgB, ids.userB, "B"],
      ]) {
        await client.query(
          'INSERT INTO "corporate_vendors" ("id","organizationId","code","name","category","paymentTermsDays","defaultCurrency","idempotencyKey","createdById","updatedById","updatedAt") VALUES ($1,$2,$3,$4,$5,30,\'USD\',$6,$7,$7,NOW())',
          [vendorId, organizationId, `VENDOR-${suffix}`, `Vendor ${suffix}`, "Professional Services", randomUUID(), actorId],
        );
      }
      await client.query("SAVEPOINT vendor_actor_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_vendors" ("id","organizationId","code","name","category","paymentTermsDays","defaultCurrency","idempotencyKey","createdById","updatedById","updatedAt") VALUES ($1,$2,$3,$4,$5,30,\'USD\',$6,$7,$7,NOW())',
          [randomUUID(), ids.orgA, "BAD-OWNER", "Bad Vendor", "Services", randomUUID(), ids.userB],
        );
        throw new Error("Expected vendor tenant guard to reject cross-tenant actors");
      } catch (error) {
        if (error.message?.startsWith("Expected vendor tenant")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/active member of the same organization/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT vendor_actor_tenant_check");
        await client.query("RELEASE SAVEPOINT vendor_actor_tenant_check");
      }

      await client.query("SAVEPOINT vendor_org_immutable_check");
      try {
        await client.query('UPDATE "corporate_vendors" SET "organizationId"=$1,"updatedById"=$2 WHERE "id"=$3', [ids.orgB, ids.userB, ids.vendorA]);
        throw new Error("Expected vendor organization ownership to be immutable");
      } catch (error) {
        if (error.message?.startsWith("Expected vendor organization")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/ownership is immutable/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT vendor_org_immutable_check");
        await client.query("RELEASE SAVEPOINT vendor_org_immutable_check");
      }

      await client.query("SAVEPOINT blocked_vendor_expense_check");
      try {
        await client.query('UPDATE "corporate_vendors" SET "status"=\'BLOCKED\' WHERE "id"=$1', [ids.vendorA]);
        await client.query(
          'INSERT INTO "Expense" ("id","organizationId","departmentId","vendorId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,\'Blocked Vendor\',\'Services\',\'Blocked vendor expense\',NOW(),\'USD\',1000,$6,NOW())',
          [randomUUID(), ids.orgA, ids.deptA, ids.vendorA, ids.userA, randomUUID()],
        );
        throw new Error("Expected blocked vendor to be rejected on expense attribution");
      } catch (error) {
        if (error.message?.startsWith("Expected blocked vendor")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/vendor must be active/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT blocked_vendor_expense_check");
        await client.query("RELEASE SAVEPOINT blocked_vendor_expense_check");
      }

      await client.query("SAVEPOINT expense_vendor_tenant_check");
      try {
        await client.query(
          'INSERT INTO "Expense" ("id","organizationId","departmentId","vendorId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,\'Vendor B\',\'Services\',\'Cross-tenant vendor\',NOW(),\'USD\',1000,$6,NOW())',
          [randomUUID(), ids.orgA, ids.deptA, ids.vendorB, ids.userA, randomUUID()],
        );
        throw new Error("Expected expense vendor guard to reject cross-tenant vendor");
      } catch (error) {
        if (error.message?.startsWith("Expected expense vendor")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/active and belong to the same organization/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT expense_vendor_tenant_check");
        await client.query("RELEASE SAVEPOINT expense_vendor_tenant_check");
      }

      const eventId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_vendor_events" ("id","vendorId","actorId","action","reason","version","snapshot","idempotencyKey") VALUES ($1,$2,$3,\'CREATE\',\'Vendor created\',1,\'{"status":"ACTIVE"}\'::jsonb,$4)',
        [eventId, ids.vendorA, ids.userA, randomUUID()],
      );
      await client.query("SAVEPOINT vendor_event_immutable_check");
      try {
        await client.query('UPDATE "corporate_vendor_events" SET "reason"=\'tampered\' WHERE "id"=$1', [eventId]);
        throw new Error("Expected vendor event immutability trigger to reject mutation");
      } catch (error) {
        if (error.message?.startsWith("Expected vendor event")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/immutable/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT vendor_event_immutable_check");
        await client.query("RELEASE SAVEPOINT vendor_event_immutable_check");
      }
    });
  });

  it("enforces project department and owner tenant boundaries", async () => {
    await fixture(async (client, ids) => {
      await client.query(
        'INSERT INTO "corporate_projects" ("id","organizationId","departmentId","ownerId","code","name","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())',
        [ids.projectA, ids.orgA, ids.deptA, ids.userA, "PROJ-A", "Tenant A Project", randomUUID()],
      );
      await client.query("SAVEPOINT project_owner_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_projects" ("id","organizationId","departmentId","ownerId","code","name","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())',
          [randomUUID(), ids.orgA, ids.deptA, ids.userB, "CROSS-OWNER", "Invalid owner", randomUUID()],
        );
        throw new Error("Expected project tenant guard to reject an inactive cross-tenant owner");
      } catch (error) {
        if (error.message?.startsWith("Expected project tenant")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/active organization member/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT project_owner_tenant_check");
        await client.query("RELEASE SAVEPOINT project_owner_tenant_check");
      }
      await client.query("SAVEPOINT project_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_projects" ("id","organizationId","departmentId","ownerId","code","name","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())',
          [randomUUID(), ids.orgA, ids.deptB, ids.userA, "CROSS-DEPT", "Invalid project", randomUUID()],
        );
        throw new Error("Expected project tenant guard to reject a foreign department");
      } catch (error) {
        if (error.message?.startsWith("Expected project tenant")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/same organization/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT project_tenant_check");
        await client.query("RELEASE SAVEPOINT project_tenant_check");
      }
    });
  });

  it("enforces project budget and expense project tenant boundaries", async () => {
    await fixture(async (client, ids) => {
      await client.query(
        'INSERT INTO "corporate_projects" ("id","organizationId","departmentId","ownerId","code","name","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())',
        [ids.projectA, ids.orgA, ids.deptA, ids.userA, "PROJ-B", "Project Budget Test", randomUUID()],
      );
      const foreignProjectId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_projects" ("id","organizationId","departmentId","ownerId","code","name","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,NOW())',
        [foreignProjectId, ids.orgB, ids.deptB, ids.userB, "PROJ-OTHER", "Other tenant project", randomUUID()],
      );
      await client.query("SAVEPOINT project_budget_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_project_budgets" ("id","organizationId","projectId","fiscalYear","periodStart","periodEnd","currency","totalMinor","idempotencyKey","createdById","updatedAt") VALUES ($1,$2,$3,2028,NOW()-INTERVAL \'1 day\',NOW()+INTERVAL \'1 year\',\'USD\',50000,$4,$5,NOW())',
          [randomUUID(), ids.orgA, foreignProjectId, randomUUID(), ids.userA],
        );
        throw new Error("Expected project budget tenant guard to reject a foreign project");
      } catch (error) {
        if (error.message?.startsWith("Expected project budget")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/same organization/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT project_budget_tenant_check");
        await client.query("RELEASE SAVEPOINT project_budget_tenant_check");
      }
      const budgetId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_project_budgets" ("id","organizationId","projectId","fiscalYear","periodStart","periodEnd","currency","totalMinor","idempotencyKey","createdById","updatedAt") VALUES ($1,$2,$3,2027,NOW()-INTERVAL \'1 day\',NOW()+INTERVAL \'1 year\',\'USD\',50000,$4,$5,NOW())',
        [budgetId, ids.orgA, ids.projectA, randomUUID(), ids.userA],
      );
      const revisionId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_project_budget_revisions" ("id","budgetId","version","action","totalMinor","snapshot","reason","actorId","idempotencyKey") VALUES ($1,$2,1,\'CREATE\',50000,\'{"status":"DRAFT"}\'::jsonb,\'Initial\',$3,$4)',
        [revisionId, budgetId, ids.userA, randomUUID()],
      );
      await client.query("SAVEPOINT project_revision_immutable_check");
      try {
        await client.query('UPDATE "corporate_project_budget_revisions" SET "reason"=\'tampered\' WHERE "id"=$1', [revisionId]);
        throw new Error("Expected project budget revision immutability trigger to reject mutation");
      } catch (error) {
        if (error.message?.startsWith("Expected project budget revision")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/immutable/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT project_revision_immutable_check");
        await client.query("RELEASE SAVEPOINT project_revision_immutable_check");
      }
      const expenseId = randomUUID();
      await client.query(
        'INSERT INTO "Expense" ("id","organizationId","departmentId","projectId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,\'Vendor\',\'Travel\',\'Project travel\',NOW(),\'USD\',1000,$6,NOW())',
        [expenseId, ids.orgA, ids.deptA, ids.projectA, ids.userA, randomUUID()],
      );
      await client.query("SAVEPOINT project_expense_check");
      try {
        await client.query(
          'INSERT INTO "Expense" ("id","organizationId","departmentId","projectId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,\'Vendor\',\'Travel\',\'Wrong project department\',NOW(),\'USD\',1000,$6,NOW())',
          [randomUUID(), ids.orgA, ids.deptA2, ids.projectA, ids.userA, randomUUID()],
        );
        throw new Error("Expected expense project guard to reject department mismatch");
      } catch (error) {
        if (error.message?.startsWith("Expected expense project")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/same organization and department/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT project_expense_check");
        await client.query("RELEASE SAVEPOINT project_expense_check");
      }
    });
  });

  it("stores notifications only for active members of the same organization", async () => {
    await fixture(async (client, ids) => {
      await client.query(
        'INSERT INTO "corporate_notifications" ("id","organizationId","recipientId","actorId","type","title","body","dedupeKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())',
        [randomUUID(), ids.orgA, ids.userA, ids.userA, "expense_decision", "Expense updated", "Your expense was reviewed.", randomUUID()],
      );
      await client.query("SAVEPOINT notification_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_notifications" ("id","organizationId","recipientId","actorId","type","title","body","dedupeKey","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,NOW())',
          [randomUUID(), ids.orgA, ids.userB, ids.userA, "expense_decision", "Cross tenant", "Not allowed.", randomUUID()],
        );
        throw new Error("Expected notification tenant guard to reject cross-tenant recipient");
      } catch (error) {
        if (error.message?.startsWith("Expected notification tenant")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/active organization member/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT notification_tenant_check");
        await client.query("RELEASE SAVEPOINT notification_tenant_check");
      }
    });
  });

  it("allows an active same-tenant approver assignment and rejects cross-tenant reviewers", async () => {
    await fixture(async (client, ids) => {
      const reviewerId = randomUUID();
      await client.query(
        'INSERT INTO "users" ("id","clerkUserId","email","updatedAt") VALUES ($1,$2,$3,NOW())',
        [reviewerId, `reviewer-${reviewerId}`, `reviewer-${reviewerId}@example.test`],
      );
      await client.query(
        'INSERT INTO "organization_members" ("id","organizationId","userId","role","status","updatedAt") VALUES ($1,$2,$3,\'APPROVER\',\'ACTIVE\',NOW())',
        [randomUUID(), ids.orgA, reviewerId],
      );
      const expenseId = randomUUID();
      await client.query(
        `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',NOW(),'USD',1000,$5,NOW())`,
        [expenseId, ids.orgA, ids.deptA, ids.userA, randomUUID()],
      );
      const assignmentId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_approval_assignments" ("id","organizationId","expenseId","reviewerId","assignedById","status","reason","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,\'ACTIVE\',\'Initial assignment\',$6,NOW())',
        [assignmentId, ids.orgA, expenseId, reviewerId, ids.userA, randomUUID()],
      );
      const saved = await client.query('SELECT "reviewerId","status" FROM "corporate_approval_assignments" WHERE "id"=$1', [assignmentId]);
      expect(saved.rows[0]).toEqual({ reviewerId, status: "ACTIVE" });

      await client.query("SAVEPOINT reviewer_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_approval_assignments" ("id","organizationId","expenseId","reviewerId","assignedById","status","reason","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,$5,\'ACTIVE\',\'Cross tenant\',$6,NOW())',
          [randomUUID(), ids.orgA, expenseId, ids.userB, ids.userA, randomUUID()],
        );
        throw new Error("Expected approval assignment tenant guard to reject cross-tenant reviewer");
      } catch (error) {
        if (error.message?.startsWith("Expected approval assignment")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/eligible organization member/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT reviewer_tenant_check");
        await client.query("RELEASE SAVEPOINT reviewer_tenant_check");
      }
    });
  });

  it("stores private receipts only for an expense and uploader in the same active tenant", async () => {
    await fixture(async (client, ids) => {
      const expenseId = randomUUID();
      await client.query(
        `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',NOW(),'USD',1000,$5,NOW())`,
        [expenseId, ids.orgA, ids.deptA, ids.userA, randomUUID()],
      );
      const receiptId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_expense_receipts" ("id","organizationId","expenseId","uploadedById","fileName","contentType","sizeBytes","sha256","data","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())',
        [receiptId, ids.orgA, expenseId, ids.userA, "receipt.png", "image/png", 8, "a".repeat(64), Buffer.from("89504e470d0a1a0a", "hex")],
      );
      const stored = await client.query('SELECT "sizeBytes","contentType" FROM "corporate_expense_receipts" WHERE "id"=$1', [receiptId]);
      expect(stored.rows[0]).toEqual({ sizeBytes: 8, contentType: "image/png" });

      await client.query("SAVEPOINT receipt_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_expense_receipts" ("id","organizationId","expenseId","uploadedById","fileName","contentType","sizeBytes","sha256","data","updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,NOW())',
          [randomUUID(), ids.orgB, expenseId, ids.userB, "cross-tenant.png", "image/png", 8, "b".repeat(64), Buffer.from("89504e470d0a1a0a", "hex")],
        );
        throw new Error("Expected receipt tenant trigger to reject cross-tenant data");
      } catch (error) {
        if (error.message?.startsWith("Expected receipt tenant")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/same organization/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT receipt_tenant_check");
        await client.query("RELEASE SAVEPOINT receipt_tenant_check");
      }
    });
  });

  it("allows an expense policy managed by an active member of the organization", async () => {
    await fixture(async (c, ids) => {
      await c.query(
        'INSERT INTO "corporate_expense_policies" ("id","organizationId","maxExpenseMinor","allowedCategories","version","createdById","updatedById","updatedAt") VALUES ($1,$2,10000,ARRAY[\'Travel\']::TEXT[],1,$3,$3,NOW())',
        [randomUUID(), ids.orgA, ids.userA],
      );
    });
  });

  it("allows valid same-organization expense and budget writes", async () => {
    await fixture(async (c, ids) => {
      const expenseId = randomUUID();
      await c.query(
        `INSERT INTO "Expense" ("id","organizationId","departmentId","employeeId","merchant","category","businessPurpose","expenseDate","currency","amountMinor","idempotencyKey","updatedAt") VALUES ($1,$2,$3,$4,'Merchant','Travel','Client visit',NOW(),'USD',1000,$5,NOW())`,
        [expenseId, ids.orgA, ids.deptA, ids.userA, randomUUID()],
      );
      await c.query(
        `INSERT INTO "ExpenseEvent" ("id","expenseId","actorId","decision","reason","idempotencyKey") VALUES ($1,$2,$3,'APPROVED','Reviewed',$4)`,
        [randomUUID(), expenseId, ids.userA, randomUUID()],
      );
      await c.query(
        'INSERT INTO "corporate_budget_allocations" ("id","budgetPlanId","departmentId","allocatedMinor","updatedAt") VALUES ($1,$2,$3,1000,NOW())',
        [randomUUID(), ids.budgetA, ids.deptA],
      );
    });
  });
});


  it("keeps organization settings history tenant-scoped and immutable", async () => {
    await fixture(async (client, ids) => {
      const snapshot = { name: "Tenant A Updated", currency: "INR", timezone: "Asia/Kolkata", fiscalYearStartMonth: 4, version: 2 };
      const eventId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_organization_settings_events" ("id","organizationId","actorId","action","version","snapshot","reason","idempotencyKey") VALUES ($1,$2,$3,\'UPDATE\',2,$4::jsonb,\'Initial settings update\',$5)',
        [eventId, ids.orgA, ids.userA, JSON.stringify(snapshot), randomUUID()],
      );
      const saved = await client.query(
        'SELECT "version","snapshot" FROM "corporate_organization_settings_events" WHERE "id"=$1',
        [eventId],
      );
      expect(saved.rows[0].version).toBe(2);
      expect(saved.rows[0].snapshot).toEqual(snapshot);

      await client.query("SAVEPOINT settings_actor_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_organization_settings_events" ("id","organizationId","actorId","action","version","snapshot","reason","idempotencyKey") VALUES ($1,$2,$3,\'UPDATE\',3,$4::jsonb,\'Cross tenant actor\',$5)',
          [randomUUID(), ids.orgA, ids.userB, JSON.stringify({ ...snapshot, version: 3 }), randomUUID()],
        );
        throw new Error("Expected settings event trigger to reject a cross-tenant actor");
      } catch (error) {
        if (error.message?.startsWith("Expected settings event")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/active member/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT settings_actor_tenant_check");
        await client.query("RELEASE SAVEPOINT settings_actor_tenant_check");
      }

      await client.query("SAVEPOINT settings_immutable_check");
      try {
        await client.query('UPDATE "corporate_organization_settings_events" SET "reason"=\'tampered\' WHERE "id"=$1', [eventId]);
        throw new Error("Expected settings event trigger to reject mutation");
      } catch (error) {
        if (error.message?.startsWith("Expected settings event")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/immutable/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT settings_immutable_check");
        await client.query("RELEASE SAVEPOINT settings_immutable_check");
      }
    });
  });


  it("keeps integration requests tenant-scoped and integration audit history immutable", async () => {
    await fixture(async (client, ids) => {
      const integrationId = randomUUID();
      const requestKey = randomUUID();
      await client.query(
        'INSERT INTO "corporate_integration_connections" ("id","organizationId","providerKey","category","displayName","status","version","requestedById","updatedById","idempotencyKey","updatedAt") VALUES ($1,$2,\'accounting.demo\',\'ACCOUNTING\',\'Accounting Demo\',\'REQUESTED\',1,$3,$3,$4,NOW())',
        [integrationId, ids.orgA, ids.userA, requestKey],
      );
      const eventId = randomUUID();
      await client.query(
        'INSERT INTO "corporate_integration_events" ("id","organizationId","integrationId","actorId","action","version","reason","snapshot","idempotencyKey") VALUES ($1,$2,$3,$4,\'REQUESTED\',1,\'Integration setup requested\',$5::jsonb,$6)',
        [eventId, ids.orgA, integrationId, ids.userA, JSON.stringify({ providerKey: "accounting.demo", status: "REQUESTED" }), randomUUID()],
      );

      await client.query("SAVEPOINT integration_actor_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_integration_connections" ("id","organizationId","providerKey","category","displayName","status","version","requestedById","updatedById","idempotencyKey","updatedAt") VALUES ($1,$2,\'other.demo\',\'OTHER\',\'Other Demo\',\'REQUESTED\',1,$3,$3,$4,NOW())',
          [randomUUID(), ids.orgA, ids.userB, randomUUID()],
        );
        throw new Error("Expected integration actor trigger to reject cross-tenant user");
      } catch (error) {
        if (error.message?.startsWith("Expected integration actor")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/active organization members/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT integration_actor_tenant_check");
        await client.query("RELEASE SAVEPOINT integration_actor_tenant_check");
      }

      await client.query("SAVEPOINT integration_event_tenant_check");
      try {
        await client.query(
          'INSERT INTO "corporate_integration_events" ("id","organizationId","integrationId","actorId","action","version","reason","snapshot","idempotencyKey") VALUES ($1,$2,$3,$4,\'REQUESTED\',1,\'Cross tenant event\',$5::jsonb,$6)',
          [randomUUID(), ids.orgB, integrationId, ids.userB, JSON.stringify({ status: "REQUESTED" }), randomUUID()],
        );
        throw new Error("Expected integration event trigger to reject mismatched organization");
      } catch (error) {
        if (error.message?.startsWith("Expected integration event")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/matching organization/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT integration_event_tenant_check");
        await client.query("RELEASE SAVEPOINT integration_event_tenant_check");
      }

      await client.query("SAVEPOINT integration_status_check");
      try {
        await client.query('UPDATE "corporate_integration_connections" SET "status"=\'CONNECTED\' WHERE "id"=$1', [integrationId]);
        throw new Error("Expected integration status trigger to reject unverified connection");
      } catch (error) {
        if (error.message?.startsWith("Expected integration status")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/Invalid corporate integration status transition/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT integration_status_check");
        await client.query("RELEASE SAVEPOINT integration_status_check");
      }

      await client.query("SAVEPOINT integration_immutable_check");
      try {
        await client.query('UPDATE "corporate_integration_events" SET "reason"=\'tampered\' WHERE "id"=$1', [eventId]);
        throw new Error("Expected integration event trigger to reject mutation");
      } catch (error) {
        if (error.message?.startsWith("Expected integration event")) throw error;
        expect(error.code).toBe("23514");
        expect(error.message).toMatch(/immutable/);
      } finally {
        await client.query("ROLLBACK TO SAVEPOINT integration_immutable_check");
        await client.query("RELEASE SAVEPOINT integration_immutable_check");
      }
    });
  });

  it("serializes concurrent corporate budget lifecycle transactions with the organization advisory lock", async () => {
    const organizationId = `budget-lock-${randomUUID()}`;
    const first = await pool.connect();
    const second = await pool.connect();
    const probe = await pool.connect();
    let secondAttemptStarted;
    const attemptStarted = new Promise((resolve) => { secondAttemptStarted = resolve; });
    let secondLock;
    try {
      await first.query("BEGIN");
      await first.query("SELECT pg_advisory_xact_lock(hashtext($1))", [organizationId]);

      await second.query("BEGIN");
      secondLock = (async () => {
        secondAttemptStarted();
        await second.query("SELECT pg_advisory_xact_lock(hashtext($1))", [organizationId]);
      })();
      await attemptStarted;

      await probe.query("BEGIN");
      const probeResult = await probe.query(
        "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired",
        [organizationId],
      );
      expect(probeResult.rows[0].acquired).toBe(false);
      await probe.query("ROLLBACK");

      await first.query("COMMIT");
      await expect(secondLock).resolves.toBeUndefined();
      const secondOwnsLock = await probe.query(
        "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired",
        [organizationId],
      );
      expect(secondOwnsLock.rows[0].acquired).toBe(false);
      await second.query("COMMIT");

      const available = await probe.query(
        "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired",
        [organizationId],
      );
      expect(available.rows[0].acquired).toBe(true);
      await probe.query("ROLLBACK");
    } finally {
      await first.query("ROLLBACK").catch(() => {});
      await second.query("ROLLBACK").catch(() => {});
      await probe.query("ROLLBACK").catch(() => {});
      first.release();
      second.release();
      probe.release();
    }
  });


  it("allows only one overlapping corporate budget activation under concurrent transactions", async () => {
    const organizationId = `budget-activation-${randomUUID()}`;
    const actorId = randomUUID();
    const firstBudgetId = randomUUID();
    const secondBudgetId = randomUUID();
    const seed = await pool.connect();
    const first = await pool.connect();
    const second = await pool.connect();
    let secondAttemptStarted;
    const secondStarted = new Promise((resolve) => { secondAttemptStarted = resolve; });
    let secondActivation;
    try {
      await seed.query(
        'INSERT INTO "users" ("id","clerkUserId","email","updatedAt") VALUES ($1,$2,$3,NOW())',
        [actorId, `budget-activation-${actorId}`, `budget-activation-${actorId}@example.test`],
      );
      await seed.query(
        'INSERT INTO "Organization" ("id","ownerId","name") VALUES ($1,$2,$3)',
        [organizationId, actorId, "Concurrent budget activation"],
      );
      await seed.query(
        `INSERT INTO "organization_members" ("id","organizationId","userId","role","status","updatedAt") VALUES ($1,$2,$3,'OWNER','ACTIVE',NOW())`,
        [randomUUID(), organizationId, actorId],
      );
      for (const [id, name, key] of [
        [firstBudgetId, "First competing plan", `first-${firstBudgetId}`],
        [secondBudgetId, "Second competing plan", `second-${secondBudgetId}`],
      ]) {
        await seed.query(
          'INSERT INTO "corporate_budget_plans" ("id","organizationId","name","fiscalYear","periodStart","periodEnd","currency","totalMinor","status","version","idempotencyKey","createdById","updatedAt") VALUES ($1,$2,$3,2027,NOW()-INTERVAL \'1 day\',NOW()+INTERVAL \'1 year\',\'USD\',100000,\'DRAFT\',1,$4,$5,NOW())',
          [id, organizationId, name, key, actorId],
        );
      }

      // Mirror the activation transaction's critical section and overlap predicate:
      // acquire the organization lock, inspect committed active periods, then activate.
      const activate = async (client, budgetId, started) => {
        await client.query("BEGIN");
        started?.();
        await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [organizationId]);
        const current = await client.query(
          'SELECT "id","periodStart","periodEnd","status" FROM "corporate_budget_plans" WHERE "id"=$1 AND "organizationId"=$2 AND "status"=\'DRAFT\' FOR UPDATE',
          [budgetId, organizationId],
        );
        if (!current.rowCount) {
          await client.query("COMMIT");
          return false;
        }
        const overlap = await client.query(
          'SELECT "id" FROM "corporate_budget_plans" WHERE "organizationId"=$1 AND "id"<>$2 AND "status"=\'ACTIVE\' AND "periodStart"<=$3 AND "periodEnd">=$4 LIMIT 1',
          [organizationId, budgetId, current.rows[0].periodEnd, current.rows[0].periodStart],
        );
        if (overlap.rowCount) {
          await client.query("COMMIT");
          return false;
        }
        await client.query(
          'UPDATE "corporate_budget_plans" SET "status"=\'ACTIVE\',"version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1 AND "organizationId"=$2 AND "status"=\'DRAFT\' AND "version"=1',
          [budgetId, organizationId],
        );
        await client.query("COMMIT");
        return true;
      };

      await first.query("BEGIN");
      await first.query("SELECT pg_advisory_xact_lock(hashtext($1))", [organizationId]);
      const firstCurrent = await first.query(
        'SELECT "periodStart","periodEnd" FROM "corporate_budget_plans" WHERE "id"=$1 AND "organizationId"=$2 AND "status"=\'DRAFT\' FOR UPDATE',
        [firstBudgetId, organizationId],
      );
      const firstOverlap = await first.query(
        'SELECT "id" FROM "corporate_budget_plans" WHERE "organizationId"=$1 AND "id"<>$2 AND "status"=\'ACTIVE\' AND "periodStart"<=$3 AND "periodEnd">=$4 LIMIT 1',
        [organizationId, firstBudgetId, firstCurrent.rows[0].periodEnd, firstCurrent.rows[0].periodStart],
      );
      expect(firstOverlap.rowCount).toBe(0);
      await first.query(
        'UPDATE "corporate_budget_plans" SET "status"=\'ACTIVE\',"version"="version"+1,"updatedAt"=NOW() WHERE "id"=$1 AND "organizationId"=$2 AND "status"=\'DRAFT\' AND "version"=1',
        [firstBudgetId, organizationId],
      );

      secondActivation = activate(second, secondBudgetId, secondAttemptStarted);
      await secondStarted;
      const probe = await seed.query(
        "SELECT pg_try_advisory_xact_lock(hashtext($1)) AS acquired",
        [organizationId],
      );
      expect(probe.rows[0].acquired).toBe(false);

      await first.query("COMMIT");
      await expect(secondActivation).resolves.toBe(false);

      const active = await seed.query(
        'SELECT "id" FROM "corporate_budget_plans" WHERE "organizationId"=$1 AND "status"=\'ACTIVE\' AND "periodStart"<=NOW()+INTERVAL \'1 year\' AND "periodEnd">=NOW()-INTERVAL \'1 day\'',
        [organizationId],
      );
      expect(active.rows).toHaveLength(1);
      expect(active.rows[0].id).toBe(firstBudgetId);
    } finally {
      await first.query("ROLLBACK").catch(() => {});
      await second.query("ROLLBACK").catch(() => {});
      await seed.query('DELETE FROM "corporate_budget_plans" WHERE "organizationId"=$1', [organizationId]).catch(() => {});
      await seed.query('DELETE FROM "Organization" WHERE "id"=$1', [organizationId]).catch(() => {});
      await seed.query('DELETE FROM "users" WHERE "id"=$1', [actorId]).catch(() => {});
      first.release();
      second.release();
      seed.release();
    }
  });

afterAll(async () => pool.end());
