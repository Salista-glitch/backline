export async function request(path, options = {}) {
  const response = await fetch(path, options);

  if (response.status === 204) {
    return null;
  }

  const result = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(result?.message ?? "Backline is unavailable. Try again.");
    error.code = result?.code;
    throw error;
  }

  return result;
}
