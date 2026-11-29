// The backend implements the JSON-response variant of stateless MCP Streamable HTTP.
export async function readWorkspaceResources({ signal } = {}) {
  let sequence = 0;
  let protocolVersion;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  else signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 12000);
  async function send(method, params, notification = false) {
    const id = notification ? undefined : ++sequence;
    const headers = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (protocolVersion) headers['MCP-Protocol-Version'] = protocolVersion;
    const response = await fetch('/mcp', {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers,
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
      signal: controller.signal,
    });
    if (!response.ok) {
      if (response.status === 401)
        throw new Error('Sign in to reconnect to your workspace.');
      throw new Error(
        'Workspace connection failed (HTTP ' + response.status + ').'
      );
    }
    if (notification && response.status === 202) return;
    const message = await response.json();
    if (message.jsonrpc !== '2.0' || message.id !== id || message.error) {
      throw new Error('The workspace returned an invalid MCP response.');
    }
    return message.result;
  }
  try {
    const info = await send('initialize', {
      protocolVersion: '2025-11-25',
      capabilities: {},
      clientInfo: { name: 'Multi8Browser Workspace', version: '1.0.0' },
    });
    if (
      !['2025-11-25', '2025-06-18', '2025-03-26'].includes(
        info?.protocolVersion
      ) ||
      !info.capabilities?.tools
    ) {
      throw new Error('This workspace does not support profile tools.');
    }
    protocolVersion = info.protocolVersion;
    await send('notifications/initialized', undefined, true);
    async function read(name) {
      const result = await send('tools/call', { name, arguments: {} });
      const data = result.content?.find((item) => item.type === 'text');
      if (!data || result.isError)
        throw new Error('Unable to read workspace resources.');
      const rows = JSON.parse(data.text);
      if (!Array.isArray(rows))
        throw new Error('Unexpected workspace response.');
      return rows;
    }
    const [profiles, sessions] = await Promise.all([
      read('list_profiles'),
      read('list_sessions'),
    ]);
    return { profiles, sessions };
  } catch (error) {
    if (controller.signal.aborted && !signal?.aborted)
      throw new Error('The workspace connection timed out.');
    throw error;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
