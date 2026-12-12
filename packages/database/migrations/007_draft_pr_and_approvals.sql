CREATE TABLE IF NOT EXISTS approval_tokens (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  patch_proposal_id UUID NOT NULL REFERENCES patch_proposals(id) ON DELETE CASCADE,
  issued_to_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_approval_tokens_patch
  ON approval_tokens(patch_proposal_id);

CREATE TABLE IF NOT EXISTS pull_requests (
  id UUID PRIMARY KEY,
  patch_proposal_id UUID NOT NULL UNIQUE REFERENCES patch_proposals(id) ON DELETE CASCADE,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider_pr_id TEXT NOT NULL,
  branch_name TEXT NOT NULL,
  url TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('draft', 'open', 'closed')) DEFAULT 'draft',
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
