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
  const rawText = await response.text();
  let data = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      if (!response.ok) {
        const err = new Error(rawText.slice(0, 200) || `HTTP ${response.status} error`);
        err.status = response.status;
        throw err;
      }
      throw new Error("Invalid JSON response from server");
    }
  }

  if (!response.ok) {
    const rawDetail = data?.detail;
    let msg = "API request failed";
    if (typeof rawDetail === "string") {
      msg = rawDetail;
    } else if (Array.isArray(rawDetail)) {
      msg =
        rawDetail
          .map((item) => (item?.msg || "").replace(/^Value error,\s*/i, "").trim())
          .filter(Boolean)
          .join("; ") || "Validation error";
    } else if (rawDetail?.message) {
      msg = rawDetail.message;
    } else if (rawDetail) {
      msg = JSON.stringify(rawDetail);
    }

    if (response.status === 401 && endpoint !== "/auth/login") {
      window.dispatchEvent(new CustomEvent("allisons:unauthorized", { detail: { message: msg } }));
    }

    const err = new Error(msg);
    err.status = response.status;
    err.detail = rawDetail;
    err.code = typeof rawDetail === "object" && !Array.isArray(rawDetail) ? rawDetail?.code : undefined;
    throw err;
  }

  const reqId = response.headers.get("X-Request-ID");
  if (reqId && data && typeof data === "object" && !Array.isArray(data)) {
    data._request_id = reqId;
  }

  return data;
}
