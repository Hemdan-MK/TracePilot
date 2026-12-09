import { describe, expect, it } from "vitest";
import {
  DuplicateResourceError,
  InMemoryIdentityStore,
} from "../src/index.js";

describe("InMemoryIdentityStore", () => {
  it("enforces unique email and workspace slug", async () => {
    const store = new InMemoryIdentityStore();
    const user = await store.createUser({
      email: "Alice@Example.com",
      displayName: "Alice",
      passwordHash: "hash-1",
    });

    await expect(
      store.createUser({
        email: "alice@example.com",
        displayName: "Alice 2",
        passwordHash: "hash-2",
      }),
    ).rejects.toBeInstanceOf(DuplicateResourceError);

    const workspace = await store.createWorkspaceWithOwner({
      name: "Core Platform",
      slug: "core-platform",
      ownerUserId: user.id,
    });
    expect(workspace.role).toBe("workspace_owner");

    await expect(
      store.createWorkspaceWithOwner({
        name: "Core Platform 2",
        slug: "core-platform",
        ownerUserId: user.id,
      }),
    ).rejects.toBeInstanceOf(DuplicateResourceError);
  });

  it("scopes listed workspaces to active memberships", async () => {
    const store = new InMemoryIdentityStore();
    const alice = await store.createUser({
      email: "alice@example.com",
      displayName: "Alice",
      passwordHash: "hash",
    });
    const bob = await store.createUser({
      email: "bob@example.com",
      displayName: "Bob",
      passwordHash: "hash",
    });

    const wsA = await store.createWorkspaceWithOwner({
      name: "Workspace A",
      slug: "ws-a",
      ownerUserId: alice.id,
    });
    await store.createWorkspaceWithOwner({
      name: "Workspace B",
      slug: "ws-b",
      ownerUserId: bob.id,
    });

    const aliceWorkspaces = await store.listWorkspacesForUser(alice.id);
    expect(aliceWorkspaces).toHaveLength(1);
    expect(aliceWorkspaces[0]?.id).toBe(wsA.id);

    await store.upsertMembership({
      workspaceId: wsA.id,
      userId: bob.id,
      role: "viewer",
      status: "revoked",
    });
    const bobWorkspaces = await store.listWorkspacesForUser(bob.id);
    expect(bobWorkspaces.map((w) => w.slug)).toEqual(["ws-b"]);
  });
});
