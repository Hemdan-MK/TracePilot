import {
  mcpToolNameSchema,
  type McpToolName,
  type McpToolResult,
  type WorkflowState,
} from "@tracepilot/contracts";
import { getAllowedToolsForState, type ToolGateway } from "./gateway.js";

export interface McpToolDescriptor {
  name: McpToolName;
  description: string;
}

const TOOL_DESCRIPTIONS: Record<McpToolName, string> = {
  "github.get_repository_metadata":
    "Read metadata for an authorized, selected repository.",
  "github.list_branches":
    "List branches for an authorized, selected repository.",
  "github.get_file_at_commit":
    "Read a file at a specific commit SHA from an authorized repository.",
  "github.search_code":
    "Search indexed code chunks within an authorized repository.",
  "logs.search_events":
    "Search redacted log events within an authorized workspace log source.",
  "github.create_branch":
    "Create a branch in an authorized repository (requires approval token).",
  "github.create_draft_pull_request":
    "Create a draft pull request in an authorized repository (requires approval token).",
};

export interface JsonRpcRequest {
  jsonrpc: "2.0";
  id: string | number;
  method: "tools/list" | "tools/call";
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number;
  result?: unknown;
  error?: { code: number; message: string };
}

export class TracePilotMcpServer {
  constructor(private readonly gateway: ToolGateway) {}

  listToolsForState(state: WorkflowState): McpToolDescriptor[] {
    return getAllowedToolsForState(state).map((name) => ({
      name,
      description: TOOL_DESCRIPTIONS[name],
    }));
  }

  async handleJsonRpc(
    request: JsonRpcRequest,
    context: {
      workspaceId: string;
      actorUserId: string;
      workflowState: WorkflowState;
      requestId: string;
      approvalToken?: string;
    },
  ): Promise<JsonRpcResponse> {
    if (request.method === "tools/list") {
      return {
        jsonrpc: "2.0",
        id: request.id,
        result: { tools: this.listToolsForState(context.workflowState) },
      };
    }

    if (request.method === "tools/call") {
      const rawName = request.params?.["name"];
      const parsedName = mcpToolNameSchema.safeParse(rawName);
      if (!parsedName.success) {
        return {
          jsonrpc: "2.0",
          id: request.id,
          error: { code: -32602, message: "Unknown or invalid tool name" },
        };
      }
      const args =
        typeof request.params?.["arguments"] === "object" &&
        request.params?.["arguments"] !== null
          ? (request.params["arguments"] as Record<string, unknown>)
          : {};

      const toolResult: McpToolResult = await this.gateway.executeTool({
        workspaceId: context.workspaceId,
        actorUserId: context.actorUserId,
        workflowState: context.workflowState,
        requestId: context.requestId,
        toolName: parsedName.data,
        toolInput: args,
        ...(context.approvalToken
          ? { approvalToken: context.approvalToken }
          : {}),
      });

      return {
        jsonrpc: "2.0",
        id: request.id,
        result: toolResult,
      };
    }

    return {
      jsonrpc: "2.0",
      id: request.id,
      error: { code: -32601, message: "Method not found" },
    };
  }
}
