import type { Request, Response } from "express";
import type { Runtime } from "./runtime.js";
import { PodService } from "./pod-service.js";
import { callMcpTool, MCP_TOOLS } from "./mcp-tools.js";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export async function handleMcpRpc(
  runtime: Runtime,
  message: JsonRpcRequest,
  pod?: PodService,
): Promise<Record<string, unknown> | null> {
  const id = message.id ?? null;
  const method = message.method ?? "";

  if (method === "notifications/initialized" || method.startsWith("notifications/")) {
    return null;
  }

  try {
    if (method === "initialize") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "vitalctl", version: "0.1.0" },
        },
      };
    }
    if (method === "ping") {
      return { jsonrpc: "2.0", id, result: {} };
    }
    if (method === "tools/list") {
      return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
    }
    if (method === "tools/call") {
      const params = message.params ?? {};
      const name = String(params.name ?? "");
      const args = (params.arguments as Record<string, unknown>) ?? {};
      const result = await callMcpTool(runtime, name, args, pod);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
        },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32601, message: `Method not found: ${method}` },
    };
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (method === "tools/call") {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text }],
        },
      };
    }
    return {
      jsonrpc: "2.0",
      id,
      error: { code: -32000, message: text },
    };
  }
}

export function attachMcpHttp(runtime: Runtime, pod = new PodService(runtime)) {
  return async (req: Request, res: Response): Promise<void> => {
    if (req.method === "GET") {
      res.writeHead(200, {
        "content-type": "text/event-stream",
        "cache-control": "no-cache",
        connection: "keep-alive",
      });
      res.write(`event: endpoint\ndata: /mcp\n\n`);
      const keep = setInterval(() => {
        try {
          if (!res.writableEnded) {
            res.write(`: keepalive\n\n`);
          }
        } catch {
          clearInterval(keep);
        }
      }, 15000);
      keep.unref?.();
      req.on("close", () => clearInterval(keep));
      return;
    }

    if (req.method !== "POST") {
      res.status(405).end();
      return;
    }

    const parsed = (req.body ?? {}) as JsonRpcRequest | JsonRpcRequest[];
    const messages = Array.isArray(parsed) ? parsed : [parsed];
    const replies = [];
    for (const message of messages) {
      const reply = await handleMcpRpc(runtime, message, pod);
      if (reply) replies.push(reply);
    }
    res.status(200).json(Array.isArray(parsed) ? replies : replies[0] ?? {});
  };
}

export async function runStdioMcp(runtime: Runtime): Promise<void> {
  const pod = new PodService(runtime);
  let buffer = Buffer.alloc(0);
  let draining = false;
  let pending = false;

  process.stdin.on("data", (chunk) => {
    buffer = Buffer.concat([buffer, chunk as Buffer]);
    scheduleDrain();
  });

  function scheduleDrain(): void {
    if (draining) {
      pending = true;
      return;
    }
    draining = true;
    void (async () => {
      try {
        do {
          pending = false;
          await drain();
        } while (pending);
      } finally {
        draining = false;
      }
    })();
  }

  async function drain(): Promise<void> {
    while (true) {
      const headerEnd = buffer.indexOf("\r\n\r\n");
      if (headerEnd !== -1) {
        const header = buffer.subarray(0, headerEnd).toString("utf8");
        const match = header.match(/Content-Length:\s*(\d+)/i);
        if (!match) {
          buffer = buffer.subarray(headerEnd + 4);
          continue;
        }
        const length = Number(match[1]);
        const start = headerEnd + 4;
        if (buffer.length < start + length) return;
        const json = buffer.subarray(start, start + length).toString("utf8");
        buffer = buffer.subarray(start + length);
        await dispatch(json);
        continue;
      }

      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      const line = buffer.subarray(0, newline).toString("utf8").trim();
      buffer = buffer.subarray(newline + 1);
      if (line) await dispatch(line);
    }
  }

  async function dispatch(json: string): Promise<void> {
    let message: JsonRpcRequest;
    try {
      message = JSON.parse(json) as JsonRpcRequest;
    } catch {
      writeMessage({
        jsonrpc: "2.0",
        id: null,
        error: { code: -32700, message: "Parse error" },
      });
      return;
    }
    const reply = await handleMcpRpc(runtime, message, pod);
    if (reply) writeMessage(reply);
  }
}

function writeMessage(message: Record<string, unknown>): void {
  const json = JSON.stringify(message);
  const payload = `Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`;
  process.stdout.write(payload);
}

