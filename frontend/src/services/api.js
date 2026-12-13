export const API_BASE_URL = import.meta.env.VITE_API_URL || "/api/v1";

export async function apiRequest(endpoint, method = "GET", body = null) {
  const token = localStorage.getItem("allisons_token");
  const headers = {
    "Content-Type": "application/json",
  };
  if (token) {
    headers["Authorization"] = `Bearer ${token}`;
  }

  const config = {
    method,
    headers,
  };

  if (body) {
    config.body = JSON.stringify(body);
  }

  const response = await fetch(`${API_BASE_URL}${endpoint}`, config);
  const data = await response.json();

  if (!response.ok) {
    const rawDetail = data?.detail;
    const msg =
      typeof rawDetail === "string"
        ? rawDetail
        : rawDetail?.message || JSON.stringify(rawDetail) || "API request failed";
    const err = new Error(msg);
    err.status = response.status;
    err.detail = rawDetail;
    err.code = typeof rawDetail === "object" ? rawDetail?.code : undefined;
    throw err;
  }

  const reqId = response.headers.get("X-Request-ID");
  if (reqId && data && typeof data === "object" && !Array.isArray(data)) {
    data._request_id = reqId;
  }

  return data;
}
