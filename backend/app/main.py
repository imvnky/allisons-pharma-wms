import asyncio
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from app.core.config import settings
from app.core.middleware import ApiLoggingMiddleware
from app.api.v1.auth import router as auth_router
from app.api.v1.reconciliation import router as reconciliation_router
from app.api.v1.counts import router as counts_router
from app.api.v1.shipments import router as shipments_router
from app.api.v1.alerts import router as alerts_router
from app.api.v1.hq import router as hq_router
from app.api.v1.admin import router as admin_router
from app.api.v1.products import router as products_router
from app.api.v1.dashboard import router as dashboard_router
from app.api.v1.tracking import router as tracking_router
from app.api.v1.inventory_cycles import router as inventory_cycles_router
from app.api.v1.opening_stock import router as opening_stock_router
from app.api.v1.reports import router as reports_router
from app.api.v1.email_center import router as email_center_router, email_scheduler_loop

app = FastAPI(
    title=settings.PROJECT_NAME,
    openapi_url=f"{settings.API_V1_STR}/openapi.json",
    docs_url=f"{settings.API_V1_STR}/docs",
    redoc_url=f"{settings.API_V1_STR}/redoc"
)

# CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Observability Logging Middleware
from app.db.init_db import run_migrations

app.add_middleware(ApiLoggingMiddleware)

@app.on_event("startup")
async def on_startup():
    run_migrations()
    asyncio.create_task(email_scheduler_loop())

# Include Routers
app.include_router(auth_router, prefix=settings.API_V1_STR)
app.include_router(reconciliation_router, prefix=settings.API_V1_STR)
app.include_router(counts_router, prefix=settings.API_V1_STR)
app.include_router(shipments_router, prefix=settings.API_V1_STR)
app.include_router(alerts_router, prefix=settings.API_V1_STR)
app.include_router(hq_router, prefix=settings.API_V1_STR)
app.include_router(admin_router, prefix=settings.API_V1_STR)
app.include_router(products_router, prefix=settings.API_V1_STR)
app.include_router(dashboard_router, prefix=settings.API_V1_STR)
app.include_router(tracking_router, prefix=settings.API_V1_STR)
app.include_router(inventory_cycles_router, prefix=settings.API_V1_STR)
app.include_router(opening_stock_router, prefix=settings.API_V1_STR)
app.include_router(reports_router, prefix=settings.API_V1_STR)
app.include_router(email_center_router, prefix=settings.API_V1_STR)

@app.get("/")
def root():
    return {
        "status": "online",
        "system": "Alisons WMS - Warehouse Management System",
        "version": "1.0.0",
        "docs": f"{settings.API_V1_STR}/docs"
    }

