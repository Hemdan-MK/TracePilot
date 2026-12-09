import { randomUUID } from "node:crypto";
import type {
  AuditEvent,
  AuthUser,
  MembershipStatus,
  Workspace,
  WorkspaceMembership,
  WorkspaceRole,
} from "@tracepilot/contracts";
import type { DatabasePool } from "./index.js";

export interface StoredUser extends AuthUser {
  passwordHash: string;
}

export interface StoredSession {
  id: string;
  userId: string;
  tokenHash: string;
  expiresAt: string;
  createdAt: string;
}

export class DuplicateResourceError extends Error {
  readonly resource: string;

  constructor(resource: string, message: string) {
    super(message);
    this.resource = resource;
  }
}

export interface IdentityStore {
  createUser(input: {
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<StoredUser>;
  findUserByEmail(email: string): Promise<StoredUser | null>;
  findUserById(id: string): Promise<StoredUser | null>;

  createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredSession>;
  findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: StoredSession; user: StoredUser } | null>;
  deleteSessionByTokenHash(tokenHash: string): Promise<void>;

  createWorkspaceWithOwner(input: {
    name: string;
    slug: string;
    ownerUserId: string;
  }): Promise<Workspace>;
  listWorkspacesForUser(userId: string): Promise<Workspace[]>;
  findWorkspaceById(workspaceId: string): Promise<Workspace | null>;

  getMembership(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMembership | null>;
  listMemberships(workspaceId: string): Promise<WorkspaceMembership[]>;
  upsertMembership(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    status: MembershipStatus;
  }): Promise<WorkspaceMembership>;

  recordAuditEvent(input: {
    workspaceId: string | null;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    requestId: string;
    metadata?: Record<string, unknown>;
  }): Promise<AuditEvent>;
  listAuditEvents(workspaceId: string, limit?: number): Promise<AuditEvent[]>;
}

function isPgUniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "23505"
  );
}

export class PostgresIdentityStore implements IdentityStore {
  constructor(private readonly pool: DatabasePool) {}

  async createUser(input: {
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<StoredUser> {
    const id = randomUUID();
    const normalizedEmail = input.email.trim().toLowerCase();
    try {
      const result = await this.pool.query<{
        id: string;
        email: string;
        display_name: string;
        password_hash: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO users (id, email, display_name, password_hash)
         VALUES ($1, $2, $3, $4)
         RETURNING id, email, display_name, password_hash, created_at, updated_at`,
        [id, normalizedEmail, input.displayName.trim(), input.passwordHash],
      );
      const row = result.rows[0];
      if (!row) {
        throw new Error("Failed to insert user");
      }
      return {
        id: row.id,
        email: row.email,
        displayName: row.display_name,
        passwordHash: row.password_hash,
        createdAt: row.created_at.toISOString(),
        updatedAt: row.updated_at.toISOString(),
      };
    } catch (error) {
      if (isPgUniqueViolation(error)) {
        throw new DuplicateResourceError(
          "user",
          "A user with this email already exists",
        );
      }
      throw error;
    }
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const normalizedEmail = email.trim().toLowerCase();
    const result = await this.pool.query<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, email, display_name, password_hash, created_at, updated_at
       FROM users WHERE email = $1`,
      [normalizedEmail],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      passwordHash: row.password_hash,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    const result = await this.pool.query<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      created_at: Date;
      updated_at: Date;
    }>(
      `SELECT id, email, display_name, password_hash, created_at, updated_at
       FROM users WHERE id = $1`,
      [id],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      passwordHash: row.password_hash,
      createdAt: row.created_at.toISOString(),
      updatedAt: row.updated_at.toISOString(),
    };
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredSession> {
    const id = randomUUID();
    const result = await this.pool.query<{
      id: string;
      user_id: string;
      token_hash: string;
      expires_at: Date;
      created_at: Date;
    }>(
      `INSERT INTO sessions (id, user_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)
       RETURNING id, user_id, token_hash, expires_at, created_at`,
      [id, input.userId, input.tokenHash, input.expiresAt],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to create session");
    }
    return {
      id: row.id,
      userId: row.user_id,
      tokenHash: row.token_hash,
      expiresAt: row.expires_at.toISOString(),
      createdAt: row.created_at.toISOString(),
    };
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: StoredSession; user: StoredUser } | null> {
    const result = await this.pool.query<{
      session_id: string;
      session_user_id: string;
      token_hash: string;
      expires_at: Date;
      session_created_at: Date;
      user_id: string;
      email: string;
      display_name: string;
      password_hash: string;
      user_created_at: Date;
      user_updated_at: Date;
    }>(
      `SELECT s.id AS session_id, s.user_id AS session_user_id, s.token_hash,
              s.expires_at, s.created_at AS session_created_at,
              u.id AS user_id, u.email, u.display_name, u.password_hash,
              u.created_at AS user_created_at, u.updated_at AS user_updated_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = $1`,
      [tokenHash],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      session: {
        id: row.session_id,
        userId: row.session_user_id,
        tokenHash: row.token_hash,
        expiresAt: row.expires_at.toISOString(),
        createdAt: row.session_created_at.toISOString(),
      },
      user: {
        id: row.user_id,
        email: row.email,
        displayName: row.display_name,
        passwordHash: row.password_hash,
        createdAt: row.user_created_at.toISOString(),
        updatedAt: row.user_updated_at.toISOString(),
      },
    };
  }

  async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    await this.pool.query("DELETE FROM sessions WHERE token_hash = $1", [
      tokenHash,
    ]);
  }

  async createWorkspaceWithOwner(input: {
    name: string;
    slug: string;
    ownerUserId: string;
  }): Promise<Workspace> {
    const workspaceId = randomUUID();
    const membershipId = randomUUID();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const wsResult = await client.query<{
        id: string;
        name: string;
        slug: string;
        created_at: Date;
      }>(
        `INSERT INTO workspaces (id, name, slug)
         VALUES ($1, $2, $3)
         RETURNING id, name, slug, created_at`,
        [workspaceId, input.name.trim(), input.slug],
      );
      await client.query(
        `INSERT INTO workspace_memberships (id, workspace_id, user_id, role, status)
         VALUES ($1, $2, $3, 'workspace_owner', 'active')`,
        [membershipId, workspaceId, input.ownerUserId],
      );
      await client.query("COMMIT");
      const row = wsResult.rows[0];
      if (!row) {
        throw new Error("Failed to create workspace");
      }
      return {
        id: row.id,
        name: row.name,
        slug: row.slug,
        role: "workspace_owner",
        createdAt: row.created_at.toISOString(),
      };
    } catch (error) {
      await client.query("ROLLBACK");
      if (isPgUniqueViolation(error)) {
        throw new DuplicateResourceError(
          "workspace",
          "A workspace with this slug already exists",
        );
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listWorkspacesForUser(userId: string): Promise<Workspace[]> {
    const result = await this.pool.query<{
      id: string;
      name: string;
      slug: string;
      role: WorkspaceRole;
      created_at: Date;
    }>(
      `SELECT w.id, w.name, w.slug, m.role, w.created_at
       FROM workspaces w
       JOIN workspace_memberships m ON m.workspace_id = w.id
       WHERE m.user_id = $1 AND m.status = 'active'
       ORDER BY w.created_at DESC`,
      [userId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      role: row.role,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async findWorkspaceById(workspaceId: string): Promise<Workspace | null> {
    const result = await this.pool.query<{
      id: string;
      name: string;
      slug: string;
      created_at: Date;
    }>("SELECT id, name, slug, created_at FROM workspaces WHERE id = $1", [
      workspaceId,
    ]);
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      name: row.name,
      slug: row.slug,
      createdAt: row.created_at.toISOString(),
    };
  }

  async getMembership(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMembership | null> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      user_id: string;
      email: string;
      display_name: string;
      role: WorkspaceRole;
      status: MembershipStatus;
      created_at: Date;
    }>(
      `SELECT m.id, m.workspace_id, m.user_id, u.email, u.display_name,
              m.role, m.status, m.created_at
       FROM workspace_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1 AND m.user_id = $2`,
      [workspaceId, userId],
    );
    const row = result.rows[0];
    if (!row) {
      return null;
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    };
  }

  async listMemberships(workspaceId: string): Promise<WorkspaceMembership[]> {
    const result = await this.pool.query<{
      id: string;
      workspace_id: string;
      user_id: string;
      email: string;
      display_name: string;
      role: WorkspaceRole;
      status: MembershipStatus;
      created_at: Date;
    }>(
      `SELECT m.id, m.workspace_id, m.user_id, u.email, u.display_name,
              m.role, m.status, m.created_at
       FROM workspace_memberships m
       JOIN users u ON u.id = m.user_id
       WHERE m.workspace_id = $1
       ORDER BY m.created_at ASC`,
      [workspaceId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      role: row.role,
      status: row.status,
      createdAt: row.created_at.toISOString(),
    }));
  }

  async upsertMembership(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    status: MembershipStatus;
  }): Promise<WorkspaceMembership> {
    const id = randomUUID();
    await this.pool.query(
      `INSERT INTO workspace_memberships (id, workspace_id, user_id, role, status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, user_id)
       DO UPDATE SET role = EXCLUDED.role, status = EXCLUDED.status`,
      [id, input.workspaceId, input.userId, input.role, input.status],
    );
    const membership = await this.getMembership(input.workspaceId, input.userId);
    if (!membership) {
      throw new Error("Failed to load upserted membership");
    }
    return membership;
  }

  async recordAuditEvent(input: {
    workspaceId: string | null;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    requestId: string;
    metadata?: Record<string, unknown>;
  }): Promise<AuditEvent> {
    const id = randomUUID();
    const result = await this.pool.query<{
      id: string;
      workspace_id: string | null;
      actor_user_id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      request_id: string;
      metadata_json: Record<string, unknown>;
      created_at: Date;
    }>(
      `INSERT INTO audit_events
         (id, workspace_id, actor_user_id, action, resource_type, resource_id, request_id, metadata_json)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb)
       RETURNING id, workspace_id, actor_user_id, action, resource_type, resource_id, request_id, metadata_json, created_at`,
      [
        id,
        input.workspaceId,
        input.actorUserId,
        input.action,
        input.resourceType,
        input.resourceId,
        input.requestId,
        JSON.stringify(input.metadata ?? {}),
      ],
    );
    const row = result.rows[0];
    if (!row) {
      throw new Error("Failed to record audit event");
    }
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      actorUserId: row.actor_user_id,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      requestId: row.request_id,
      metadata: row.metadata_json,
      createdAt: row.created_at.toISOString(),
    };
  }

  async listAuditEvents(
    workspaceId: string,
    limit = 50,
  ): Promise<AuditEvent[]> {
    const boundedLimit = Math.min(Math.max(limit, 1), 200);
    const result = await this.pool.query<{
      id: string;
      workspace_id: string | null;
      actor_user_id: string;
      action: string;
      resource_type: string;
      resource_id: string;
      request_id: string;
      metadata_json: Record<string, unknown>;
      created_at: Date;
    }>(
      `SELECT id, workspace_id, actor_user_id, action, resource_type, resource_id,
              request_id, metadata_json, created_at
       FROM audit_events
       WHERE workspace_id = $1
       ORDER BY created_at DESC
       LIMIT $2`,
      [workspaceId, boundedLimit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      workspaceId: row.workspace_id,
      actorUserId: row.actor_user_id,
      action: row.action,
      resourceType: row.resource_type,
      resourceId: row.resource_id,
      requestId: row.request_id,
      metadata: row.metadata_json,
      createdAt: row.created_at.toISOString(),
    }));
  }
}

export class InMemoryIdentityStore implements IdentityStore {
  private readonly users = new Map<string, StoredUser>();
  private readonly usersByEmail = new Map<string, string>();
  private readonly sessionsByTokenHash = new Map<string, StoredSession>();
  private readonly workspaces = new Map<string, Workspace>();
  private readonly workspaceIdBySlug = new Map<string, string>();
  private readonly memberships = new Map<
    string,
    {
      id: string;
      workspaceId: string;
      userId: string;
      role: WorkspaceRole;
      status: MembershipStatus;
      createdAt: string;
    }
  >();
  private readonly auditEvents: AuditEvent[] = [];

  async createUser(input: {
    email: string;
    displayName: string;
    passwordHash: string;
  }): Promise<StoredUser> {
    const normalizedEmail = input.email.trim().toLowerCase();
    if (this.usersByEmail.has(normalizedEmail)) {
      throw new DuplicateResourceError(
        "user",
        "A user with this email already exists",
      );
    }
    const now = new Date().toISOString();
    const user: StoredUser = {
      id: randomUUID(),
      email: normalizedEmail,
      displayName: input.displayName.trim(),
      passwordHash: input.passwordHash,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    this.usersByEmail.set(normalizedEmail, user.id);
    return user;
  }

  async findUserByEmail(email: string): Promise<StoredUser | null> {
    const id = this.usersByEmail.get(email.trim().toLowerCase());
    if (!id) {
      return null;
    }
    return this.users.get(id) ?? null;
  }

  async findUserById(id: string): Promise<StoredUser | null> {
    return this.users.get(id) ?? null;
  }

  async createSession(input: {
    userId: string;
    tokenHash: string;
    expiresAt: Date;
  }): Promise<StoredSession> {
    const session: StoredSession = {
      id: randomUUID(),
      userId: input.userId,
      tokenHash: input.tokenHash,
      expiresAt: input.expiresAt.toISOString(),
      createdAt: new Date().toISOString(),
    };
    this.sessionsByTokenHash.set(input.tokenHash, session);
    return session;
  }

  async findSessionByTokenHash(
    tokenHash: string,
  ): Promise<{ session: StoredSession; user: StoredUser } | null> {
    const session = this.sessionsByTokenHash.get(tokenHash);
    if (!session) {
      return null;
    }
    const user = this.users.get(session.userId);
    if (!user) {
      return null;
    }
    return { session, user };
  }

  async deleteSessionByTokenHash(tokenHash: string): Promise<void> {
    this.sessionsByTokenHash.delete(tokenHash);
  }

  async createWorkspaceWithOwner(input: {
    name: string;
    slug: string;
    ownerUserId: string;
  }): Promise<Workspace> {
    if (this.workspaceIdBySlug.has(input.slug)) {
      throw new DuplicateResourceError(
        "workspace",
        "A workspace with this slug already exists",
      );
    }
    const now = new Date().toISOString();
    const workspace: Workspace = {
      id: randomUUID(),
      name: input.name.trim(),
      slug: input.slug,
      createdAt: now,
    };
    this.workspaces.set(workspace.id, workspace);
    this.workspaceIdBySlug.set(workspace.slug, workspace.id);

    await this.upsertMembership({
      workspaceId: workspace.id,
      userId: input.ownerUserId,
      role: "workspace_owner",
      status: "active",
    });

    return { ...workspace, role: "workspace_owner" };
  }

  async listWorkspacesForUser(userId: string): Promise<Workspace[]> {
    const result: Workspace[] = [];
    for (const membership of this.memberships.values()) {
      if (membership.userId === userId && membership.status === "active") {
        const ws = this.workspaces.get(membership.workspaceId);
        if (ws) {
          result.push({ ...ws, role: membership.role });
        }
      }
    }
    return result.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findWorkspaceById(workspaceId: string): Promise<Workspace | null> {
    return this.workspaces.get(workspaceId) ?? null;
  }

  async getMembership(
    workspaceId: string,
    userId: string,
  ): Promise<WorkspaceMembership | null> {
    const record = this.memberships.get(`${workspaceId}:${userId}`);
    if (!record) {
      return null;
    }
    const user = this.users.get(record.userId);
    if (!user) {
      return null;
    }
    return {
      id: record.id,
      workspaceId: record.workspaceId,
      userId: record.userId,
      email: user.email,
      displayName: user.displayName,
      role: record.role,
      status: record.status,
      createdAt: record.createdAt,
    };
  }

  async listMemberships(workspaceId: string): Promise<WorkspaceMembership[]> {
    const result: WorkspaceMembership[] = [];
    for (const record of this.memberships.values()) {
      if (record.workspaceId === workspaceId) {
        const user = this.users.get(record.userId);
        if (user) {
          result.push({
            id: record.id,
            workspaceId: record.workspaceId,
            userId: record.userId,
            email: user.email,
            displayName: user.displayName,
            role: record.role,
            status: record.status,
            createdAt: record.createdAt,
          });
        }
      }
    }
    return result.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async upsertMembership(input: {
    workspaceId: string;
    userId: string;
    role: WorkspaceRole;
    status: MembershipStatus;
  }): Promise<WorkspaceMembership> {
    const key = `${input.workspaceId}:${input.userId}`;
    const existing = this.memberships.get(key);
    this.memberships.set(key, {
      id: existing?.id ?? randomUUID(),
      workspaceId: input.workspaceId,
      userId: input.userId,
      role: input.role,
      status: input.status,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });
    const membership = await this.getMembership(input.workspaceId, input.userId);
    if (!membership) {
      throw new Error("Failed to load upserted membership");
    }
    return membership;
  }

  async recordAuditEvent(input: {
    workspaceId: string | null;
    actorUserId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    requestId: string;
    metadata?: Record<string, unknown>;
  }): Promise<AuditEvent> {
    const event: AuditEvent = {
      id: randomUUID(),
      workspaceId: input.workspaceId,
      actorUserId: input.actorUserId,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      requestId: input.requestId,
      metadata: input.metadata ?? {},
      createdAt: new Date().toISOString(),
    };
    this.auditEvents.push(event);
    return event;
  }

  async listAuditEvents(
    workspaceId: string,
    limit = 50,
  ): Promise<AuditEvent[]> {
    const boundedLimit = Math.min(Math.max(limit, 1), 200);
    return this.auditEvents
      .filter((event) => event.workspaceId === workspaceId)
      .slice(-boundedLimit)
      .reverse();
  }
}
