import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';

const maxBytes = 32 * 1024;

function fail(res, status, message) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      id: null,
      error: { code: -32000, message },
    })
  );
}

function createTools(workspace) {
  const server = new McpServer({ name: 'Multi8Browser', version: '1.0.0' });
  const register = (name, description, rows) => {
    server.registerTool(
      name,
      {
        description,
        inputSchema: {},
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          openWorldHint: false,
        },
      },
      async () => ({
        content: [{ type: 'text', text: JSON.stringify(rows()) }],
      })
    );
  };
  register(
    'list_profiles',
    'List browser profiles visible to the signed-in member.',
    () =>
      workspace.profiles.map(({ id, name, group, permission, status }) => ({
        id,
        name,
        group,
        permission,
        status,
      }))
  );
  register(
    'list_sessions',
    'List browser sessions visible to the signed-in member.',
    () =>
      workspace.sessions.map(({ id, profileId, startedAt }) => ({
        id,
        profileId,
        startedAt,
      }))
  );
  return server;
}

// The same authenticated, permission-filtered state builder serves /api/state and /mcp.
// Do not initialize demo identities here: MCP calls require an existing app session.
export async function handleMcp(req, res, { state, allowLocalHttp = false }) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(
    req.socket.remoteAddress
  );
  if (!req.socket.encrypted && !(allowLocalHttp && loopback)) {
    return fail(res, 403, 'HTTPS is required.');
  }
  // The caller applies the same trusted-origin policy used by the JSON API.
  if (req.headers['sec-fetch-site'] === 'cross-site')
    return fail(res, 403, 'Origin rejected.');
  if (!state()) return fail(res, 401, 'Sign in to the workspace.');
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    return fail(res, 405, 'Use POST for stateless MCP.');
  }
  if (
    req.headers['content-type']?.split(';')[0].trim().toLowerCase() !==
    'application/json'
  ) {
    return fail(res, 415, 'Expected application/json.');
  }
  if (Number(req.headers['content-length']) > maxBytes)
    return fail(res, 413, 'Request too large.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) return fail(res, 413, 'Request too large.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return fail(res, 400, 'Invalid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body))
    return fail(res, 400, 'Expected one JSON-RPC message.');
  const workspace = state();
  if (!workspace) return fail(res, 401, 'Your session has expired.');
  const server = createTools(workspace);
  const transport = new StreamableHTTPServerTransport({
    enableJsonResponse: true,
    sessionIdGenerator: undefined,
  });
  res.once('close', () => {
    void server.close().catch(() => {});
  });
  await server.connect(transport);
  await transport.handleRequest(req, res, body);
}
