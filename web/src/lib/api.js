export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error?.message ?? 'No se pudo conectar con el servidor');
    this.status = status;
    this.code = body?.error?.code;
    this.details = body?.error?.details;
  }
}

async function request(path, { method = 'GET', body, receipt } = {}) {
  let response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: {
        ...(body && { 'Content-Type': 'application/json' }),
        ...(receipt && { Authorization: `Bearer ${receipt}` }),
      },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data);
  return data;
}

export const createSecret = (body) => request('/secrets', { method: 'POST', body });
export const findSecret = (id) => request(`/secrets/${id}`);
export const openSecret = (id, access) => request(`/secrets/${id}/open`, { method: 'POST', body: { access } });
export const findReceipt = (receipt) => request('/receipt', { receipt });
export const revokeSecret = (receipt) => request('/receipt', { method: 'DELETE', receipt });
