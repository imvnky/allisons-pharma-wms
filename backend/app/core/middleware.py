import asyncio
import time
import uuid
import traceback
from datetime import datetime
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from app.core.database import SessionLocal, engine
from app.models.entities import ApiLog
from app.core.security import decode_access_token


def _persist_api_log(
    req_id: str,
    method: str,
    path: str,
    status_code: int,
    user_id,
    username,
    warehouse_id,
    level: str,
    error_stack,
    path_params: dict,
    query_params: dict,
    latency_ms: float,
):
    db = SessionLocal()
    try:
        log_entry = ApiLog(
            request_id=req_id,
            message=f"{method} {path} - Status {status_code}",
            user_id=user_id,
            username=username,
            warehouse_id=warehouse_id,
            level=level,
            error_stack=error_stack,
            payload={"path_params": path_params, "query_params": query_params},
            module_name="API-GATEWAY",
            file_name=path.split("/")[3] if len(path.split("/")) > 3 else "main.py",
            method_name=f"{method} {path}",
            activity_title=f"ApiCall:{path}",
            status_code=status_code,
            latency_ms=latency_ms,
        )
        db.add(log_entry)
        db.commit()
    except Exception as log_err:
        try:
            db.rollback()
        except Exception:
            pass
        print(f"Failed to write API log: {log_err}")
    finally:
        db.close()


class ApiLoggingMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        start_time = time.time()

        # Correlation / Request Identification Number
        req_id = request.headers.get("X-Request-ID")
        if not req_id:
            date_str = datetime.now().strftime("%Y%m%d")
            short_hash = uuid.uuid4().hex[:6].upper()
            req_id = f"REQ-{date_str}-{short_hash}"

        request.state.request_id = req_id

        # Extract user if token present
        auth_header = request.headers.get("Authorization")
        user_id = None
        username = None
        warehouse_id = None

        if auth_header and auth_header.startswith("Bearer "):
            token = auth_header.split(" ")[1]
            payload = decode_access_token(token)
            if payload:
                user_id = payload.get("user_id")
                username = payload.get("sub")
                warehouse_id = payload.get("warehouse_id")

        error_stack = None
        status_code = 500
        response = None

        try:
            response = await call_next(request)
            status_code = response.status_code
            response.headers["X-Request-ID"] = req_id
            response.headers["Access-Control-Expose-Headers"] = "X-Request-ID"
            return response
        except Exception as exc:
            error_stack = traceback.format_exc()
            raise exc
        finally:
            latency_ms = round((time.time() - start_time) * 1000, 2)
            level = "INFO"
            if 400 <= status_code < 500:
                level = "WARN"
            elif status_code >= 500 or error_stack is not None:
                level = "ERROR"

            # Skip logging noisy/read health checks or static files; log /api/v1 without blocking response in PostgreSQL
            path = request.url.path
            if path.startswith("/api/v1"):
                log_args = (
                    req_id,
                    request.method,
                    path,
                    status_code,
                    user_id,
                    username,
                    warehouse_id,
                    level,
                    error_stack,
                    dict(request.path_params),
                    dict(request.query_params),
                    latency_ms,
                )
                if engine.dialect.name == "sqlite":
                    _persist_api_log(*log_args)
                else:
                    asyncio.create_task(asyncio.to_thread(_persist_api_log, *log_args))

